# Flexit

A Chrome extension (Manifest V3) for Google Meet. Make a hand gesture and you vanish from your video with an animated effect. Make the same gesture again to come back.

Video is processed on your device. Flexit does not record or upload it.

## Status

Early prototype (version 0.1.0). Automated tests cover gesture rules and settings. The visual effects were previewed with a drawn figure, and behaviour varies with camera, lighting and computer.

## Install

1. Unzip the project and keep the `flexit` folder somewhere permanent.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the folder that contains `manifest.json`.

After changing any file, click the reload icon on Flexit, then reload the Meet tab.

## Use

1. Join a meeting on https://meet.google.com with your camera on.
2. In the Flexit box, click **Capture background** and step out of the frame until the countdown ends.
3. Step back in. Hold a gesture for about 1 second (or wave side to side).
4. To return, repeat the **same** gesture.

To return instantly, press **Alt+Shift+R** (Option+Shift+R on Mac) or click **Restore me**.

Keep the camera still after capturing the background. Capture it again if the camera, resolution or lighting changes.

## Gestures

| Gesture | How to do it | Default effect |
|---|---|---|
| Namaste | Start with both hands visible, then press palms together | Smoke |
| Snap pose | Thumb touches middle fingertip, index up, other two curled | Crumbling dust |
| Peace | Index and middle fingers in a V | Blue glitch |
| Fist | Closed hand | Lightning |
| Wave | Open palm, side to side at least 3 times | White ghost ribbons |
| OK | Thumb and index make a circle, other fingers up | Blue portal |

## Settings

Click the Flexit icon to:

- turn Flexit or single gestures on and off
- choose the effect for each gesture
- set transition speed and smoke colour
- show debug values in Meet

Optional, off by default: auto-mute while vanished, sound effects, leave the meeting after the exit effect, and entrance mode (join hidden). Auto-mute and leaving depend on Meet's buttons, so try them in a test call first.

The popup also opens the **Gesture Guide** and the **Test Studio**, where you can practise without joining a meeting.

## Before an important call

Test with a second device or a friend and check what **they** see. A vanish effect is for fun, not a privacy tool: your microphone stays on unless you mute it or enable auto-mute.

## Troubleshooting

| Problem | Try |
|---|---|
| No Flexit box in Meet | Reload the extension, then the Meet tab |
| Gesture does nothing | Capture the background first, hold still, keep hands in frame |
| Wrong gesture detected | Improve lighting and turn on debug values |
| Stuck vanished | Click **Restore me** or press Alt+Shift+R |
| Video stutters | Close other heavy apps and tabs |

## Project layout

| Path | Purpose |
|---|---|
| `manifest.json` | Extension setup and permissions |
| `src/content_main.js` | Camera takeover, state and Meet controls |
| `src/content_isolated.js` | Passes saved settings to the Meet page |
| `src/gestures.js` | Gesture detection |
| `src/effects.js` | WebGL effects |
| `src/popup.*`, `src/guide.*`, `src/studio.*` | Settings, guide and practice pages |
| `vendor/`, `models/` | Bundled MediaPipe code and models |
| `test/` | Automated tests |

## Development

Run the tests (needs Node.js):

```bash
node --test test/*.js
```

Keep these when editing:

- Never send the raw camera to Meet unless the state is visible.
- Capture the background only while visible.
- Load `settings.js` in the MAIN content script only. Listing it in both worlds broke the extension.
- Load WASM through `Module.instantiateWasm`.

## Credits

Hand tracking and body segmentation use [Google MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache 2.0).

No license has been chosen for Flexit yet.
