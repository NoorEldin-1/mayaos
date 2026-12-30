# maya-os Public API — v1

Base URL: `https://your-instance.example.com/api/v1`

The newest reference, with the actions of every section, is at `/docs/api`, and as an
OpenAPI document at `/api/v1/openapi.json`.

All endpoints need an API token. An admin creates one from Settings → API tokens. It opens
one workspace. Send it as a bearer token:

```
Authorization: Bearer YOUR_TOKEN
Accept: application/json
```

## Versioning

`/api/v1/*` is stable — non-breaking changes only. Breaking changes will ship under
`/api/v2/*` with a deprecation window on v1.

## Rate limits

- **120 requests per minute** for all tokens of a workspace together.
- A token can have a lower limit of its own.

Exceeding the limit returns `429 Too Many Requests` with a `Retry-After` header.

## Abilities

Tokens are issued with one or more **abilities** that gate which endpoints they
can call. Pick the narrowest set that fits.

| Ability               | Grants access to                                        |
|-----------------------|---------------------------------------------------------|
| `*`                   | Everything its owner may do                             |
| `read`                | The reading actions of `POST /{engine}/run`, `GET /engines`, `GET /usage` |
| `write`               | All actions of `POST /{engine}/run`, `GET /engines`, `GET /usage` |
| `posts:read`          | `GET /posts`, `GET /posts/{id}`                         |
| `posts:write`         | `POST /posts`, `PUT /posts/{id}`, `DELETE /posts/{id}`  |
| `integrations:read`   | `GET /integrations`, `GET /integrations/{id}`           |
| `media:read`          | `GET /media`                                            |
| `media:write`         | `POST /media/upload`, `POST /media/upload-url`          |
| `analytics:read`      | `GET /analytics/*`                                      |
| `notifications:read`  | `GET /notifications`                                    |

## Identity

### `GET /me`

Returns the authenticated user plus the organization the token operates on.

```
GET /api/v1/me
```

## Posts

### `GET /posts`

Paginated list of posts in the current organization.

| Query param | Type   | Notes                                       |
|-------------|--------|---------------------------------------------|
| `from`      | date   | If both `from` and `to` are set, returns calendar view. |
| `to`        | date   | ISO 8601 date.                              |

### `GET /posts/{id}`

Returns a single post with its tags and integration.

### `POST /posts`

Create a draft (or schedule, by setting `state: QUEUE`).

```json
{
  "content": "Hello world",
  "integration_id": "ckabc...",
  "state": "DRAFT",
  "published_at": "2026-06-01T12:00:00Z",
  "tags": ["<uuid>"],
  "image": [{ "id": "<media-uuid>" }]
}
```

### `PUT /posts/{id}`

Update an existing post. Same shape as create (partial).

### `DELETE /posts/{id}`

Soft-delete a post.

## Integrations

### `GET /integrations`

List of connected social accounts for the current organization (cached server-side
for 5 minutes per organization).

### `GET /integrations/{id}`

Single integration. Secrets (`access_token`, `refresh_token`) are never returned.

## Media

### `GET /media`

Paginated library of uploaded files.

### `POST /media/upload`

`multipart/form-data` with field `file`. Images are auto-converted to WebP, capped
at 2048×2048, and EXIF-stripped. Max file size 50 MB.

### `POST /media/upload-url`

```json
{ "url": "https://example.com/photo.jpg" }
```

Server-side fetch with SSRF guard (blocks loopback, private ranges, link-local).

## Analytics

### `GET /analytics/overview`

| Query | Notes              |
|-------|--------------------|
| `days`| Look-back window (default 30). |

### `GET /analytics/channel/{integration_id}`

Per-channel post stats grouped by state.

## Notifications

### `GET /notifications`

| Query    | Notes                                |
|----------|--------------------------------------|
| `unread` | `1` to filter to unread only.        |
| `limit`  | 1-100 (default 20).                  |

## Errors

| Status | Meaning                                                    |
|--------|------------------------------------------------------------|
| 401    | Missing/invalid token.                                     |
| 403    | Token doesn't carry the required ability.                  |
| 404    | Resource not found, or not owned by your organization.     |
| 422    | Validation error — body has `errors` keyed by field name.  |
| 429    | Rate limit exceeded.                                       |
| 500    | Server error. Retry with exponential backoff.              |
