<?php

namespace App\Services;

use App\Models\Media;
use App\Repositories\MediaRepository;
use App\Support\SsrfGuard;
use Illuminate\Http\UploadedFile;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Intervention\Image\Drivers\Gd\Driver;
use Intervention\Image\ImageManager;

class MediaService extends BaseService
{
    public const MAX_IMAGE_DIMENSION = 2048;
    public const JPEG_QUALITY        = 85;
    private const IMAGE_EXTS         = ['jpg', 'jpeg', 'png', 'gif', 'webp'];

    public function __construct(private readonly MediaRepository $repo)
    {
        parent::__construct($repo);
    }

    public function forOrganization(string $orgId, int $perPage = 40): LengthAwarePaginator
    {
        return $this->repo->forOrganization($orgId, $perPage);
    }

    public function upload(UploadedFile $file, string $orgId, string $disk = 'public'): Media
    {
        $ext = strtolower($file->getClientOriginalExtension());

        if (in_array($ext, self::IMAGE_EXTS, true)) {
            // Re-encode through Intervention: strips EXIF, caps dimensions, converts to JPEG.
            // JPEG (not WebP) so the file works with Instagram's Graph API which rejects WebP.
            $encoded = $this->processImage(file_get_contents($file->getRealPath()));
            $path    = 'media/' . Str::ulid() . '.jpg';
            Storage::disk($disk)->put($path, $encoded);

            return $this->repo->createForOrg($orgId, [
                'path' => $path,
                'name' => pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME) . '.jpg',
                'ext'  => 'jpg',
                'size' => strlen($encoded),
            ]);
        }

        // Non-image (video/audio/pdf): store as-is. NOTE the extension is derived
        // from the MIME type, so an audio/mp4 voice note lands as ".mp4" and is
        // served as video/mp4. That is deliberate — this server has no mapping
        // for ".m4a" and would serve it as application/octet-stream, which the
        // messaging platforms reject outright. See WhatsAppIntegration for why
        // WhatsApp voice notes are encoded as mp3 instead.
        $path = Storage::disk($disk)->put('media', $file);

        return $this->repo->createForOrg($orgId, [
            'path' => $path,
            'name' => $file->getClientOriginalName(),
            'ext'  => $ext,
            'size' => $file->getSize(),
        ]);
    }

    public const REMOTE_FETCH_MAX_BYTES = 50 * 1024 * 1024; // 50 MB

    public function uploadFromUrl(string $url, string $orgId, string $disk = 'public'): Media
    {
        SsrfGuard::assertSafe($url);

        // Cheap probe: reject obviously oversized files before downloading.
        try {
            $head = Http::timeout(8)->head($url);
            $declared = (int) ($head->header('Content-Length') ?: 0);
            if ($declared > self::REMOTE_FETCH_MAX_BYTES) {
                throw new \RuntimeException(
                    'Remote file exceeds the ' . (self::REMOTE_FETCH_MAX_BYTES / 1024 / 1024) . ' MB size limit.'
                );
            }
        } catch (\Illuminate\Http\Client\ConnectionException) {
            // HEAD not supported by some servers — fall through to GET with cap below.
        }

        $response = Http::withOptions([
            'allow_redirects' => ['max' => 3],
            // Cap the download at our limit. Anything larger throws below.
        ])
            ->timeout(30)
            ->get($url);

        if ($response->failed()) {
            throw new \RuntimeException("Failed to fetch URL: HTTP {$response->status()}");
        }

        $contents = $response->body();
        if (strlen($contents) > self::REMOTE_FETCH_MAX_BYTES) {
            throw new \RuntimeException(
                'Remote file exceeds the ' . (self::REMOTE_FETCH_MAX_BYTES / 1024 / 1024) . ' MB size limit.'
            );
        }

        $filename = basename(parse_url($url, PHP_URL_PATH)) ?: 'file';
        $ext      = strtolower(pathinfo($filename, PATHINFO_EXTENSION) ?: 'jpg');

        if (in_array($ext, self::IMAGE_EXTS, true)) {
            $contents = $this->processImage($contents);
            $ext      = 'jpg';
            $filename = pathinfo($filename, PATHINFO_FILENAME) . '.jpg';
        }

        $path = 'media/' . Str::ulid() . '.' . $ext;

        Storage::disk($disk)->put($path, $contents);

        return $this->repo->createForOrg($orgId, [
            'path' => $path,
            'name' => $filename,
            'ext'  => $ext,
            'size' => strlen($contents),
        ]);
    }

    /**
     * Store raw image bytes (e.g. from AI image generation) as a media item.
     * Always re-encoded to JPEG: caps dimensions, strips metadata, and yields a
     * format every social API accepts.
     */
    public function uploadFromBinary(string $contents, string $orgId, string $name = 'ai-image.jpg', string $disk = 'public'): Media
    {
        $encoded = $this->processImage($contents);
        $path    = 'media/' . Str::ulid() . '.jpg';

        Storage::disk($disk)->put($path, $encoded);

        return $this->repo->createForOrg($orgId, [
            'path' => $path,
            'name' => $name,
            'ext'  => 'jpg',
            'size' => strlen($encoded),
        ]);
    }

    /**
     * Store raw video bytes (e.g. from Sora) as an MP4 media item — no image
     * processing. The .mp4 path lets providers' findVideo() detect it as a video.
     */
    public function uploadFromVideoBinary(string $contents, string $orgId, string $name = 'ai-video.mp4', string $disk = 'public'): Media
    {
        $path = 'media/' . Str::ulid() . '.mp4';

        Storage::disk($disk)->put($path, $contents);

        return $this->repo->createForOrg($orgId, [
            'path' => $path,
            'name' => $name,
            'ext'  => 'mp4',
            'size' => strlen($contents),
        ]);
    }

    private function processImage(string $binary): string
    {
        $manager = new ImageManager(new Driver());
        $image   = $manager->read($binary);

        if ($image->width() > self::MAX_IMAGE_DIMENSION || $image->height() > self::MAX_IMAGE_DIMENSION) {
            $image->scaleDown(width: self::MAX_IMAGE_DIMENSION, height: self::MAX_IMAGE_DIMENSION);
        }

        // Re-encoding to JPEG strips EXIF metadata as a side effect, and JPEG is
        // the only image format universally accepted across social APIs
        // (Instagram's Graph API in particular rejects WebP and PNG for posts).
        return (string) $image->toJpeg(self::JPEG_QUALITY);
    }

    public function publicUrl(Media $media, string $disk = 'public'): string
    {
        /** @var \Illuminate\Filesystem\FilesystemAdapter $fs */
        $fs = Storage::disk($disk);
        return $fs->url($media->path);
    }

    public function deleteMedia(string $id, string $disk = 'public'): void
    {
        $media = $this->repo->findOrFail($id);
        Storage::disk($disk)->delete($media->path);
        $this->repo->delete($id);
    }
}
