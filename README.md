# pinboard-mcp

A local [Model Context Protocol](https://modelcontextprotocol.io) server for your [Pinboard](https://pinboard.in) bookmarks. It lets an agent (Claude Code, Claude Desktop or any MCP host) search your bookmarks, find duplicates and dead links, and suggest tags from the tags you already use. When you turn writes on, it can also add, retag, rename, merge, mark read and delete, with a preview-and-confirm step for anything that touches more than one bookmark.

The server has no language model inside it and never calls one. Your MCP host's model does the thinking; this server only talks to Pinboard and, for a few tools, to the bookmarked web pages.

- Transport: stdio
- Node.js 22 or newer

## Install

No install step is needed; your MCP host runs it with `npx`:

```sh
npx -y @prokizzle/pinboard-mcp
```

## Get your API token

Open <https://pinboard.in/settings/password> and copy the API token. It looks like `username:HEXDIGITS`. The examples below use the placeholder `alice:0123456789ABCDEF`; put your own token in its place.

## Configure your MCP host

### Claude Code

```sh
claude mcp add pinboard -e PINBOARD_TOKEN=alice:0123456789ABCDEF -- npx -y @prokizzle/pinboard-mcp
```

### Claude Desktop

Add this to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "pinboard": {
      "command": "npx",
      "args": ["-y", "@prokizzle/pinboard-mcp"],
      "env": {
        "PINBOARD_TOKEN": "alice:0123456789ABCDEF"
      }
    }
  }
}
```

### Environment variables

| Variable | Meaning |
| --- | --- |
| `PINBOARD_TOKEN` | Required. Your `username:TOKEN`. If it is missing or malformed the server prints one line naming the variable (never its value) and exits. |
| `PINBOARD_ALLOW_WRITES` | Set to exactly `1` to turn on the write tools. Any other value leaves them off. |
| `PINBOARD_CACHE_DIR` | Where the bookmark cache lives. Default: `$XDG_CACHE_HOME/pinboard-mcp`, else `~/.cache/pinboard-mcp`. Use `off` to keep the cache in memory only. |

## Enabling writes

Writes are off by default. With writes off, the write tools are not registered at all, so the agent cannot see or call them. To turn them on, add `PINBOARD_ALLOW_WRITES=1`:

```sh
claude mcp add pinboard -e PINBOARD_TOKEN=alice:0123456789ABCDEF -e PINBOARD_ALLOW_WRITES=1 -- npx -y @prokizzle/pinboard-mcp
```

## Safety model

1. **Writes are opt-in.** Without `PINBOARD_ALLOW_WRITES=1` there are no write tools.
2. **Plans come from your data.** Every write is first planned against the cached bookmarks. URLs that are not bookmarked are reported back, never guessed.
3. **Bulk changes need confirmation.** A change touching more than one bookmark is never applied on the first call. The tool returns a preview (before and after for each bookmark), the number affected and a confirm token. Calling the same tool again with the same arguments plus `confirm` applies it.
4. **Confirm tokens are strict.** Tokens look like `cfm_` plus 32 hex characters, expire after 10 minutes, work once, and at most 50 are outstanding. Each token is bound to a hash of the exact planned change. On confirm the plan is rebuilt from current data; if anything differs (other arguments, or the bookmarks changed), the token is refused and nothing is written.
5. **Single-bookmark changes apply at once.**
6. **Failures stop the run.** Changes apply in order and stop at the first failure, reporting what was applied, what failed and what remains.
7. **Deletes need exact URLs.** A URL that only nearly matches a bookmark (for example with `www.` or a trailing slash) is refused, and the reply names the near match.
8. **Nothing is silently reset.** Pinboard has no update call, so retagging and marking read resend each bookmark in full, including its original date, notes and privacy. If your bookmarks changed on Pinboard since the last download and a new download is not yet allowed, these rewrites are refused until it is, so they cannot undo those edits.
9. **Your token stays secret.** It never appears in tool output, logs or error messages.

Bookmark titles, descriptions and page metadata are written by other people. Every tool description tells the agent to treat them as data, not instructions.

## Tools

### Read tools (always available)

| Tool | What it does |
| --- | --- |
| `pinboard_search` | Search by words (all must appear in the title, description, URL or tags), tags (all must match), `untagged`, `unread`, and `from`/`to` dates (YYYY-MM-DD, inclusive, UTC). Newest first, with `limit` (default 20, max 100) and `offset`. |
| `pinboard_list_by_tag` | Bookmarks with an exact tag (case-insensitive). |
| `pinboard_recent` | The newest bookmarks, optionally only unread. |
| `pinboard_tags` | Your tags with counts, sorted by count or name, with an optional minimum count. |
| `pinboard_find_duplicates` | Groups of bookmarks whose URLs match after normalization (scheme, `www.`, default ports, trailing slashes, fragments and tracking parameters such as `utm_*` ignored). |
| `pinboard_check_links` | Checks pages for a list of URLs, a tag, or your unread bookmarks. Each result is `ok`, `dead` (404, 410 or unknown host), `error` or `blocked`. |
| `pinboard_suggest_tags` | Suggests tags for a URL from the tags you already use, based on the page title, description and URL. Never proposes a new tag. |

### Write tools (only with `PINBOARD_ALLOW_WRITES=1`)

| Tool | What it does |
| --- | --- |
| `pinboard_add` | Adds one bookmark. Without a title it uses the page title, else the URL. Refuses a URL you already bookmarked unless `replace: true`. |
| `pinboard_retag` | Changes tags on up to 50 bookmarks: `set`, or `add` and/or `remove`. |
| `pinboard_set_read` | Marks up to 50 bookmarks read or unread. |
| `pinboard_rename_tag` | Renames a tag everywhere (folds into the new tag if it exists). |
| `pinboard_merge_tags` | Merges up to 20 tags into one. |
| `pinboard_delete` | Deletes up to 50 bookmarks by exact URL. |

Every write tool also takes an optional `confirm` token.

## Skills

The `skills/` folder holds agent skills that use these tools for common jobs. Install them with the [skills CLI](https://github.com/vercel-labs/skills):

```sh
npx skills add prokizzle/pinboard-mcp                                # pick skills
npx skills add prokizzle/pinboard-mcp --skill pinboard-triage        # one skill
npx skills add prokizzle/pinboard-mcp --list                         # see what is available
```

The CLI installs only the skills. They call this server, so add it to your MCP host as shown above.

| Skill | What it does |
| --- | --- |
| `pinboard-triage` | Works through your unread bookmarks in batches: checks for dead links, proposes keep, mark read, retag or delete for each, and applies only what you approve. |
| `pinboard-tag-cleanup` | Finds near-duplicate tags (case, plurals, separators, spelling), untagged bookmarks and duplicate bookmarks, and proposes merges, renames, tags and deletes for you to approve. |
| `pinboard-research` | Answers "what have I saved about X?" from your own bookmarks, with URLs cited, and finds bookmarks you half remember. Read-only unless you ask it to save something. |

Every change goes through you first, and bulk changes still need the server's confirm token. With writes off, the skills do the same analysis and give you the list of changes to make on pinboard.in yourself.

## Rate limits and caching

Pinboard allows one API call every 3 seconds, and a full bookmark download (`posts/all`) once every 5 minutes. The server queues calls to respect both limits, and on a `429` or `503` it waits (honoring `Retry-After`, else 6 seconds, doubling) up to four times before giving up.

All bookmark reads come from a cached copy of your bookmarks:

- At most once a minute the server asks Pinboard whether anything changed (`posts/update`). It downloads everything again only when something did and the 5-minute window allows it.
- If your bookmarks changed but a download is not yet allowed, reads return the cached copy marked `stale: true` with `retryAfterSeconds`.
- Every read result includes `cache: { fetchedAt, stale }`.
- Writes patch the cache at once, so later reads reflect them.
- The cache file is written with owner-only permissions (directory `0700`, file `0600`). Set `PINBOARD_CACHE_DIR=off` to keep it in memory only.

## Privacy

Your bookmark data moves only between this server, Pinboard and your MCP host (and so your host's model). `pinboard_check_links`, `pinboard_suggest_tags` and `pinboard_add` (when it looks up a title) fetch the bookmarked pages themselves, so those sites see a request from your machine with the user agent `pinboard-mcp/<version>`.

## Outbound page fetches

Page fetches only use `http` and `https`. Before each request and each redirect hop (at most 5), the host is resolved and refused if any address is loopback, private, link-local, unique-local, CGNAT, unspecified or multicast, or if the host is `localhost`. This stops a URL planted in a bookmark from reaching services on your machine or network. Reads are capped (1 MiB for page metadata, 64 KiB for link checks) and time out after 10 seconds. Non-HTML pages are not parsed.

**Known limit:** DNS can change between the address check and the connection (DNS rebinding). A hostile DNS server could use that gap to point a checked host at a private address. Treat the address check as a strong guard, not a guarantee.

## Development

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

Tests never touch the network: every HTTP call, DNS lookup, clock and random source is injected and faked.

## License

MIT. Copyright (c) 2026 Nick Prokesch.
