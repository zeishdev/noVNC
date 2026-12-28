# Zeish desktop viewer

`desktop.html` is the page our desktop images serve. It is separate from
upstream's `vnc.html` so that upstream files stay easy to rebase.

It connects on load, keeps other viewers connected, scales to the window, and
reconnects by itself after a drop. There is no connect button.

## URL parameters

* `view_only=1` - do not send mouse or keyboard input. This is a client-side
  setting. It is not an access control: anyone holding the URL can remove it.
* `viewer=<id>` - passed on to the WebSocket URL, so the server can tell which
  connection belongs to which embedder. The embedder makes the id up: 1 to 64
  letters, digits, `-` or `_`. A desktop server that manages who has control
  drops input from a viewer with an id until its embedder takes control for it.
  Without an id, pressing a key or button takes control.

The WebSocket is `websockify`, relative to the page. The page opens it before its
own script has loaded.

## Messages to the embedding page

When framed, the viewer posts messages to its parent. Check `event.source`
against the iframe's `contentWindow` before trusting one.

| Message | Meaning |
| --- | --- |
| `{source: 'zeish-desktop', type: 'state', state}` | `connecting`, `connected`, `reconnecting`, `expired` or `failed`. |
| `{source: 'zeish-desktop', type: 'input'}` | The person used the mouse or keyboard. Sent at most every 5 seconds. |

`expired` means the session ended and the viewer has stopped. Load a fresh URL.
A viewer in its own tab reloads itself instead, which signs the person back in.
