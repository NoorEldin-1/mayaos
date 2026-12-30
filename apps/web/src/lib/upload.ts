/**
 * Files on their way to the API. The ordinary rewrite keeps a whole body in memory and cuts it at 10 MB,
 * so a long recording would never arrive. Here it flows through piece by piece.
 */
const OURS = ['connection', 'content-length', 'expect', 'host', 'keep-alive', 'transfer-encoding'];
const PACKED = ['connection', 'content-encoding', 'content-length', 'keep-alive', 'transfer-encoding'];

const without = (headers: Headers, names: string[]): Headers => {
    const kept = new Headers(headers);
    names.forEach((name) => kept.delete(name));
    return kept;
};

export async function passFile(req: Request): Promise<Response> {
    const { pathname, search } = new URL(req.url);
    try {
        const answer = await fetch(`${process.env.API_BUILD_URL}${pathname}${search}`, {
            method: 'POST', headers: without(req.headers, OURS), body: req.body, redirect: 'manual', cache: 'no-store', signal: req.signal, duplex: 'half',
        } as RequestInit);
        return new Response(answer.body, { status: answer.status, headers: without(answer.headers, PACKED) });
    } catch {
        return Response.json({ message: 'The file did not arrive. Try again.' }, { status: 502 });
    }
}
