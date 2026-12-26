# PlasmaViewer protocol v1

The desktop interface labels FR2 **Plasme** and FR3 **Background**. The
protocol and persisted settings use the FR2 and FR3 identifiers.
At application startup, FR2 and FR3 stay hidden even if FR3 was previously
enabled. The operator can show either output explicitly. In development with a
single detected display, activating either output uses windowed geometry so it
does not cover the full display.
This temporary Plasme override does not change its saved fullscreen preference.

Control presents both output previews above a shared inspector. Selecting a
preview chooses Plasme or Background and changes the inspector to that output.
Plasme keeps its image adjustments, keyboard adjustment, geometry and window
settings together in Aspect; the larger keyboard-adjustment button sits below
the image adjustment panel. Its fullscreen/windowed icon controls sit in the
header when Plasme is selected. Background has only Sursă and Aspect tabs; Sursă
contains the gallery without a visible heading or explanatory caption. The
gallery selection changes only the preview while Background is hidden, and also
changes the live source while Background is on air.
Clicking a preview card selects its output for the inspector. The selected
gallery thumbnail has a blue outline; the removal button appears on hover or
keyboard focus, and on devices without hover.
Preview surfaces retain a 16:9 aspect ratio. Aspect controls use a compact,
responsive grid so both previews can remain visible while adjusting them.
Plasme adjustments use two columns across the available panel width. Geometry
and keyboard mode share the upper and lower rows with window settings aligned
beside keyboard mode; blocks in each row stretch to equal height, while the
narrow layout stacks these sections. Geometry inputs
remain grouped into Position and Size with open spacing and minimal borders.
Each output preview shows one action button: Afișează while hidden and Ascunde
while on air.
When Plasme is hidden, changing its display mode or geometry saves the setting
without showing the native output window. The saved settings are applied when
the output is explicitly shown. Changes to a visible output apply immediately.

PlasmaViewer listens on `127.0.0.1:47832` by default. Every request requires
`Authorization: Bearer <PLASMA_VIEWER_TOKEN>`. The server accepts requests only
on loopback:

- `GET /v1/health` returns readiness and protocol version.
- `GET /v1/state` returns the current FR2, FR3, gallery, window and display state.
- `POST /v1/commands` accepts a versioned command envelope.

Every command contains `id` (unique string), `version: 1`, an ISO-8601 `timestamp`,
`type`, and the type-specific `payload`. The supported v1 names and payloads remain
`show`, `transform`, `hide`, `disconnect-outputs`, `window`, and `reset-transform`.
Duplicate command IDs are acknowledged without applying the command again.
Unknown, malformed, or unsupported commands are rejected.

`show` validates that the image URL uses HTTP or HTTPS and returns an image
content type, then applies the supplied image and transform to FR2. `transform`
and `reset-transform` affect FR2 only. Brightness, contrast and saturation are
clamped to 0–200; zoom is clamped to 1–4; each pan axis is clamped to
`±((zoom - 1) × 50)%`, so the image continues to cover FR2. Older v1 transforms
that omit `saturation` normalize it to 100. FR2 transforms belong to the active
onAIR image and are not persisted between sessions. `reset-transform` applies
the saved FR2 brightness, contrast and saturation defaults, with zoom 1, centered
position and no flip.

`GET /v1/state` includes `transformDefaults`, the FR2 `window` settings and an
`fr3` object. FR3 reports `enabled`, derived `visible`, the common output
`displayId`, `selectedBackgroundId`, `activeBackgroundId`, and a full image
transform (`brightness`, `contrast`, `saturation`, `zoom`, `panX`, `panY`,
`flipX`). `backgrounds` lists local gallery entries with their ID, display name,
availability and a Viewer-managed media URL. MP4 entries add `kind: "video"`.
`defaultImage` remains an image-only compatibility descriptor. With an MP4
active on FR3, it is null and the image-only default bridge returns no image.
The gallery URLs do not expose source paths.
The additive `outputOrder` object defaults to `{fr2: 3, fr3: 1}`. Values are
normalized to integers from 0 to 100; the higher value places that native output
window above the other, and equal values place FR2 above FR3.

The FR1 Settings page saves persistent FR2 brightness, contrast and saturation
defaults explicitly. Saving them does not change the active onAIR image; the
profile is used for FR2 initialization and `reset-transform`.

FR1 Control uses the full available window width with two equal side-by-side
columns and compact 16:9 previews. FR2 and FR3 labels sit at the top left inside
their respective preview cards. The FR2 preview shows only the onAIR image
received from `plasma.test`. The FR3 preview uses the selected gallery entry;
selection changes only the preview when FR3 is hidden. While FR3 is on air,
selection also changes the live background. `Afișează` applies the selected
background when FR3 is hidden, and the previous live background remains in place
until the new media is ready. The same loading behavior applies when a new
onAIR image replaces the current FR2 image. FR3's brightness, contrast, saturation,
zoom, position and horizontal flip are independent of the FR2 adjustments and
apply live. Slider changes do not alter native window bounds, fullscreen state,
or z-order.

The shared inspector contains the source, transform and window controls for the
selected output. Plasme window settings include fullscreen/windowed mode,
position and dimensions, keyboard adjustment, topmost and 16:9 locking.
Settings contains the shared output monitor and persistent relative z-index
controls.

The **Adaugă fișiere** dialog in **Background** accepts images and MP4 clips together. Viewer
also accepts files dropped onto the Sursă gallery. The drop area highlights while
files are over it and has no explanatory caption. Unsupported extensions are
skipped with a notice. Both methods use native validation and copy files into
the managed gallery, with entries persisted across restarts.
Selecting an MP4 plays a muted loop in the preview. **Afișează** becomes available
after the preview decodes its first frame. On FR3 the clip starts from the
beginning, loops without sound and uses the same transform as an image.
Hiding FR3 stops its player. An unplayable clip shows an error in the preview.
Managed video URLs stream byte ranges for playback and seeking.
MP4 gallery tiles show a paused frame from the clip and an MP4 badge. If the
clip cannot be decoded, the badge remains visible on the thumbnail.
The gallery uses up to two visible rows, with eight items per row on desktop
and fewer columns on narrower windows. Additional items scroll vertically
inside the gallery. The Control page keeps scrolling inside the inspector.
Names initially come from imported filenames; rename controls are no longer
shown in the gallery (the typed rename API is retained for compatibility).
Removal uses a small red X above the thumbnail's top-right corner and requests
a localized native confirmation. Cancel is the default and leaves files,
selection and settings unchanged. Acceptance deletes only the managed copy,
never the source file. Main rechecks whether the item became live while the
confirmation was open before deleting it.
Selecting an item changes only the preview selection; the selected and
active IDs are persisted separately. An enabled active background cannot be removed
until FR3 is explicitly hidden/disconnected or another background is applied;
being temporarily covered by fullscreen FR2 does not unlock removal.
Legacy settings with one `defaultImagePath` are copied into the
gallery at startup and become both the selected and active item; existing FR3
enabled state and color settings are retained. Missing files and invalid images
remain unavailable. If a present MP4 cannot be decoded, the preview reports
the error and keeps **Afișează** disabled for that clip.

The first legacy-image migration preserves the original settings file as
`viewer-settings.pre-dual-preview.json` in Viewer userData; retries do not
overwrite that backup. Original imported files are never deleted.

FR3 is a separate, fullscreen background window on the same display as FR2,
except in development with a single detected display, where it uses centered
16:9 windowed geometry sized to at most 960 px wide.
It cannot receive focus or input. Updating either legacy display field updates
both outputs. Migration prefers the previous FR2 display when available, then
the previous FR3 display, then an available monitor; disconnecting a monitor
also keeps both outputs on the same fallback display.
On application startup, FR2 and FR3 remain hidden so the FR1 control window is
accessible. The saved FR2 fullscreen preference is retained and applied when an
explicit FR2 show action occurs. A saved enabled FR3 remains configured but is
not shown until an explicit FR3 show action or an output show command.
With the default order, FR3 stays behind windowed FR2. While visible fullscreen
FR2 occupies their common display and is above FR3, FR3 is temporarily hidden
and returns when FR2 is hidden or windowed. Explicitly placing FR3 above FR2
keeps FR3 visible above it, including fullscreen FR2. These numbers control only
the relative order of the output windows, not a global Windows z-index.
Native stacking is updated only for a relevant change in order, display, mode,
topmost or visibility; changing numeric ranks without changing their relative
order does not restack windows.

The v1 `show`, `hide`, and `disconnect-outputs` commands retain their names and
payloads. `show` reconnects FR2 and any enabled FR3. As clarified for PV-008,
`hide` clears and hides FR2 without disabling FR3; an enabled FR3 also returns
when it was temporarily covered by fullscreen FR2. `disconnect-outputs`
hides both output windows and clears the active FR2 image; it temporarily
suppresses FR3 without changing its saved enabled setting. The next `show`
reconnects the enabled outputs.

FR2 window settings persist, including its selected display, fullscreen,
topmost, bounds and `free` or `16:9` aspect mode. With `16:9` selected, main
normalizes windowed FR2 bounds after resizes and bounds changes, preserving the
edited width (or deriving it from an edited height) and clamping to the display
work area. Hidden FR2 move/resize events do not overwrite the saved windowed
bounds during startup. When leaving fullscreen, main restores the saved windowed
rectangle after the native fullscreen exit. FR3 always
uses fullscreen geometry on the common selected display and is kept at the
Windows `screen-saver` topmost level, above the taskbar and ordinary windows.
FR2 uses the same level when its saved topmost toggle is on. When both outputs
are visible and FR2 is ordered above FR3, FR2 is temporarily promoted to that
level so the configured output order remains intact; otherwise its toggle
continues to control its topmost behavior. Both output renderers hide the
cursor, and FR3 ignores mouse input natively.

FR1 also provides a non-persistent keyboard adjustment mode for windowed FR2.
Activating the mode opens an instructional dialog; closing it or pressing
Escape disables the mode. With FR1 focused, arrow keys move FR2 by 10 px, `+`
and `-` resize it proportionally, and Shift changes the step to 50 px for both
movement and resizing. The dialog itself closes the mode when dismissed. These
are not system-wide shortcuts; editable controls, fullscreen and lost focus
disable or suppress them. Main validates all bounds changes.

The renderer header contains no product logo or name. The native window title
is `PlasmaVu (<version>)` and its title bar uses the PlasmaVu application icon.
The installer product name and desktop shortcuts are PlasmaVu. The app ID and
executable name remain unchanged, and the userData location stays under the
existing PlasmaViewer directory. This preserves installed settings and managed
gallery files across the rename. The gallery, selected/applied background, FR3
adjustments, common display, and relative order are restored at startup.

Closing PlasmaVu asks for confirmation when FR2 onAIR or FR3 is live. If
confirmed, both output windows are disconnected before the application quits.
