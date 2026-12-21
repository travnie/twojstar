# Browser Media Session controls

- Feature-detect `navigator.mediaSession`. Publish current title, artist and
  artwork with `MediaMetadata`. Keep playback state synchronized with the
  actual player.
- Connect play, pause and seek handlers to the player's existing actions.
  Expose only actions the media supports. A live stream may have no seekable
  range. Clear handlers when their player is released.
- Keep on-page controls available when OS or browser controls are absent.
  Test play/pause, item transition and seek where applicable through the
  browser media hub or Android media notification as well as the page.
- In an embedded player, verify the frame owns the active media session and
  test the real browser and device for action availability.

[Media Session API](https://web.dev/articles/media-session)
