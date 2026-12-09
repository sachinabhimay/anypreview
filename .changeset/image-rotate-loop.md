---
"@anypreview/react": patch
---

Turning a picture sideways no longer makes React log "Maximum update depth exceeded" dozens of times. The shared fit-to-view scale is now reported only when it changes, not each time a renderer passes a new size object, so no renderer can loop through it.
