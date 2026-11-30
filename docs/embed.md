# Embedding a tournament

A public tournament can be shown on another website in an iframe. The widget updates live. Draft
tournaments cannot be embedded.

## Address

```
https://<your turnierwand>/t/<slug>/embed?view=<view>&group=<group id>&lang=en
```

| Parameter | Values                            | Default    |
| --------- | --------------------------------- | ---------- |
| `view`    | `table`, `matches`, `next`        | `matches`  |
| `group`   | a group id from the API, e.g. `A` | all groups |
| `lang`    | `en` for English                  | German     |

- `table`: the group tables. A tournament with a hidden ranking shows a note instead.
- `matches`: the schedule with results.
- `next`: the running match and the next matches.

Group ids are in the public JSON at `/api/v1/tournaments/<slug>` (`groups[].id`).

## Snippet

```html
<iframe
  src="https://turniere.example.org/t/fc-example-cup/embed?view=table&group=A"
  title="FC Example Cup: Gruppe A"
  width="100%"
  height="420"
  loading="lazy"
  style="border: 0"
  data-turnierwand
></iframe>
<script>
  // Optional: the widget reports its height, so the iframe needs no scroll bar.
  window.addEventListener("message", (event) => {
    if (event.origin !== "https://turniere.example.org") return;
    if (event.data?.type !== "turnierwand:height") return;
    for (const frame of document.querySelectorAll("iframe[data-turnierwand]")) {
      if (frame.contentWindow === event.source) frame.height = String(event.data.height);
    }
  });
</script>
```

Replace `https://turniere.example.org` with the address of your turnierwand.

## Headers

The embed page sends `Content-Security-Policy: frame-ancestors *`, so any site may frame it. Every
other page sends `frame-ancestors 'none'`. The embed page sends no referrer.

## Your own layout

If an iframe does not fit, read the JSON API instead: `GET /api/v1/tournaments/<slug>` or the
WebSocket at `/api/v1/tournaments/<slug>/ws`. See [api.md](api.md).
