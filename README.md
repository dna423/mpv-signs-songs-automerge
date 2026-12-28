# Vibecoded disclaimer

# mpv-signs-songs-automerge
An mpv script that lets you merge primary subs with a secondary signs/songs/karaoke track without breaking typesetting or positioning. If no Secondary Subtitle track is selected, it searches automatically for a signs or songs track.

Additionally lets you strip a secondary track of all dialogue, leaving only the signs & songs lines intact, and automatically sync primary subtitles via **alass** (two-stage Sub-to-Sub + Audio-VAD hybrid alignment).

## Usage

| Keybind | Action |
| :--- | :--- |
| **F11** | Two-stage auto-sync using **alass**: runs instant Sub-to-Sub alignment against the full English dialogue track (automatically skipping Signs/Songs tracks), then refines with Audio-VAD (8 kHz mono WAV). Produces separate 	emp_alass_sub and 	emp_alass_audio tracks and only keeps audio-adjusted lines within 1.5s of Sub-to-Sub (reverting outliers line-by-line). |
| **F12** | Manually time the first dialogue line of the primary track to the current playback position. Merge afterwards to bake the delay in (won't affect the secondary track). |
| **Ctrl+S** | Merge the secondary and primary subtitle tracks (toggle to unmerge). If no secondary subtitle is selected, searches for a Signs/Songs track. |
| **Ctrl+Alt+Shift+S** | Strip the secondary track of all dialogue and merge only Signs & Songs lines with the primary track. |
| **Shift+F** / **Shift+G** | Resize the primary subtitle while keeping the secondary subtitles at their original size. Delete the mp.add_key_binding lines at the bottom of the script to disable. |

## Installation

### Option A: All-in-One Windows Bundle (Recommended)
1. Download the latest .zip from the [**Releases**](https://github.com/dna423/mpv-signs-songs-automerge/releases) page.
2. Extract it directly into your mpv config folder (%appdata%\mpv\). This places:
   - scripts\dual_subs.js
   - lass-windows64\bin\ (lass-cli.exe, fmpeg.exe, fprobe.exe, DLLs, and LICENSE.txt)
3. No extra installs or PATH changes needed—dual_subs.js auto-detects both binaries inside lass-windows64\bin\.

### Option B: Manual Setup (Cross-Platform)
Place dual_subs.js inside your mpv scripts folder (%appdata%\mpv\scripts on Windows).

**FFmpeg** (required for extraction/merging):
* **Windows:** winget install -e --id Gyan.FFmpeg
* **macOS:** rew install ffmpeg
* **Linux:** sudo apt install ffmpeg
* Or drop fmpeg.exe into %appdata%\mpv\utils\ffmpeg.exe, or set fmpeg_path inside dual_subs.js.

**alass** (optional, required for **F11** auto-sync):
* Download a release from [kaegi/alass](https://github.com/kaegi/alass/releases).
* dual_subs.js checks ~~/alass-windows64/bin/alass-cli.exe, ~~/utils/alass-cli.exe, ~~/alass-cli.exe, PATH, or lass_path inside options.

## License
- **dual_subs.js**: licensed under the **MIT License** (see [LICENSE](LICENSE)).
- **Bundled Windows release binaries** (lass-cli.exe, fmpeg.exe, fprobe.exe, and DLLs in the release .zip): distributed separately under the **GNU General Public License v3.0 (GPL-3.0)**, NOT MIT. Full GPL-3.0 license text is included as lass-windows64\bin\LICENSE.txt. Upstream source code:
  - [kaegi/alass](https://github.com/kaegi/alass) (lass-cli 2.0.0, GPL-3.0-or-later)
  - [FFmpeg](https://github.com/FFmpeg/FFmpeg) (FFmpeg 4.2, GPL-3.0+)