// ==============================================================================
// The Auto-Merger Dual Subtitle Engine
// Silently extracts tracks, mathematically scales canvases, and layers perfectly!
// Includes Signs & Songs extraction mode (ctrl+alt+shift+s), Instant JS Font Resizing (Shift+F / Shift+G),
// Universal F12 Audio Syncing, and Automatic Sub-Delay Baking on Merge.
// ==============================================================================

var options = {
    // Optional: Fill this in if auto-detection fails or you want a custom binary location
	// example     ffmpeg_path: "C:/ffmpeg/bin/ffmpeg.exe" 
    ffmpeg_path: "",
    alass_path: ""
};

function notify(message, duration) {
    mp.osd_message(message, duration || 4);
}

// 1. Dynamic Path Resolution (~~/ points to active mpv directory)
var save_path = mp.command_native(["expand-path", "~~/Subs/"]);
if (save_path && !save_path.match(/[\\/]$/)) {
    save_path += "/";
}

// Ensure the Subs folder exists
mp.command_native_async({
    name: "subprocess",
    args: ["powershell", "-NoProfile", "-Command", "New-Item -ItemType Directory -Force -Path '" + save_path + "'"]
}, function() {});

// 2. Time Helper Functions for Timestamp Baking
function parseAssTimeToSeconds(str) {
    var m = (str || "").trim().match(/^(\d+):(\d+):(\d+)\.(\d+)$/);
    if (!m) return null;
    var hrs = parseInt(m[1], 10);
    var mins = parseInt(m[2], 10);
    var secs = parseInt(m[3], 10);
    var cs = parseInt(m[4], 10);
    var frac = m[4].length === 2 ? cs / 100 : cs / 1000;
    return hrs * 3600 + mins * 60 + secs + frac;
}

function secondsToAssTime(totalSecs) {
    if (totalSecs < 0) totalSecs = 0;
    var hrs = Math.floor(totalSecs / 3600);
    var rem = totalSecs % 3600;
    var mins = Math.floor(rem / 60);
    var secs = rem % 60;
    var wholeSecs = Math.floor(secs);
    var cs = Math.round((secs - wholeSecs) * 100);
    if (cs >= 100) { wholeSecs += 1; cs -= 100; }
    if (wholeSecs >= 60) { mins += 1; wholeSecs -= 60; }
    if (mins >= 60) { hrs += 1; mins -= 60; }
    var hrsStr = hrs.toString();
    var minsStr = (mins < 10 ? "0" : "") + mins;
    var secsStr = (wholeSecs < 10 ? "0" : "") + wholeSecs;
    var csStr = (cs < 10 ? "0" : "") + cs;
    return hrsStr + ":" + minsStr + ":" + secsStr + "." + csStr;
}

// 3. Universal F12 Audio Syncing Engine (Works on ANY Primary Subtitle Track)
function getFirstSubTimestampOfTrack(filePath) {
    if (!filePath) return null;
    try {
        var content = mp.utils.read_file(filePath);
        if (!content) return null;
        var lines = content.split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (line.indexOf('-->') !== -1) {
                var mSrt = line.split('-->')[0].trim().match(/(\d+):(\d+):(\d+)[.,](\d+)/);
                if (mSrt) return (parseInt(mSrt[1], 10) * 3600) + (parseInt(mSrt[2], 10) * 60) + parseInt(mSrt[3], 10) + (parseInt(mSrt[4], 10) / 1000);
            }
            if (line.indexOf('Dialogue:') === 0) {
                var parts = line.split(',');
                if (parts.length > 2) {
                    var mAss = parts[1].trim().match(/(\d+):(\d+):(\d+)\.(\d+)/);
                    if (mAss) {
                        var ms = parseInt(mAss[4], 10);
                        return (parseInt(mAss[1], 10) * 3600) + (parseInt(mAss[2], 10) * 60) + parseInt(mAss[3], 10) + ((mAss[4].length === 2 ? ms * 10 : ms) / 1000);
                    }
                }
            }
        }
    } catch(e) {}
    return null;
}

function syncFirstLineToCurrentPos() {
    var sid = mp.get_property_number("sid");
    if (!sid) {
        notify("Please select a Primary subtitle track first!");
        return;
    }

    var currentTime = mp.get_property_number("time-pos");
    if (currentTime === undefined || currentTime === null) return;

    var tracks = mp.get_property_native("track-list");
    var pTrack = null;
    if (tracks) {
        for (var i = 0; i < tracks.length; i++) {
            if (tracks[i].type === "sub" && tracks[i].id === sid) {
                pTrack = tracks[i];
                break;
            }
        }
    }

    var firstSubTime = null;
    if (pTrack && pTrack.external && pTrack["external-filename"]) {
        firstSubTime = getFirstSubTimestampOfTrack(pTrack["external-filename"]);
    }
    
    if (firstSubTime === null) {
        // Fallback to active cached Jimaku track or mpv sub-start property
        firstSubTime = getFirstSubTimestampOfTrack(save_path + "jimaku_live_track.ass") || 
                       getFirstSubTimestampOfTrack(save_path + "jimaku_live_track.srt") ||
                       mp.get_property_number("sub-start");
    }

    if (firstSubTime === null || firstSubTime === undefined) {
        notify("Sync failed: Could not determine first subtitle timestamp.");
        return;
    }

    var delay = currentTime - firstSubTime;
    mp.set_property_number("sub-delay", delay);
    notify("Primary Sub Synced (" + (delay > 0 ? "+" : "") + delay.toFixed(2) + "s)");
}

// 3b. Automated Sub-to-Sub Alass Alignment Engine (F11)
function getAlassExecutable() {
    if (options.alass_path && mp.utils && mp.utils.file_info(options.alass_path)) {
        return options.alass_path;
    }

    var candidates = [
        "~~/alass-windows64/bin/alass-cli.exe",
        "~~/alass-cli.exe",
        "~~/utils/alass-cli.exe",
        "~~/alass.exe",
        "~~/utils/alass.exe"
    ];

    for (var i = 0; i < candidates.length; i++) {
        var expanded = mp.command_native(["expand-path", candidates[i]]);
        if (mp.utils && mp.utils.file_info(expanded)) {
            return expanded;
        }
    }

    return "alass-cli";
}

function extractAlassError(result, error) {
    var err = "";
    if (result) {
        if (result.stderr && result.stderr.trim()) {
            err = result.stderr.trim();
        } else if (result.stdout && result.stdout.trim()) {
            var outLines = result.stdout.trim().split(/\r?\n/);
            for (var li = 0; li < outLines.length; li++) {
                var line = outLines[li].trim();
                if (line.toLowerCase().indexOf("error") !== -1) {
                    err = line;
                    break;
                }
            }
            if (!err && outLines.length > 0) {
                err = outLines[outLines.length - 1].trim();
            }
        }
    }
    return err || error || "Status " + (result ? result.status : "unknown");
}

function parseAlassBlocks(stdout) {
    var pattern = /shifted block of (\d+) subtitles with length [^\n\r]+ by (-?)(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/g;
    var match;
    var blocks = [];
    while ((match = pattern.exec(stdout || "")) !== null) {
        var count = parseInt(match[1], 10);
        var sign = match[2] === "-" ? -1 : 1;
        var hrs = match[3] ? parseInt(match[3], 10) : 0;
        var mins = parseInt(match[4], 10);
        var secs = parseFloat(match[5]);
        blocks.push({ count: count, delay: sign * (hrs * 3600 + mins * 60 + secs) });
    }
    blocks.sort(function(a, b) { return b.count - a.count; });
    return blocks;
}

function parseSrtStartSeconds(line) {
    var m = (line || "").split("-->")[0].trim().match(/(\d+):(\d+):(\d+)[.,](\d+)/);
    if (!m) return null;
    return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4], 10) / 1000;
}

function mergeAlassHybrid(subPath, audioPath, targetExt, maxDeltaSec) {
    var subText = mp.utils.read_file(subPath);
    var audText = mp.utils.read_file(audioPath);
    if (!subText || !audText) return { ok: false, reason: "read failed" };

    var subLines = subText.split(/\r?\n/);
    var audLines = audText.split(/\r?\n/);
    if (subLines.length !== audLines.length) {
        return { ok: false, reason: "line count mismatch" };
    }

    var isSrt = targetExt === ".srt";
    var outLines = [];
    var keptAudio = 0;
    var keptSub = 0;

    for (var i = 0; i < subLines.length; i++) {
        var sLine = subLines[i];
        var aLine = audLines[i];
        var sTime = null;
        var aTime = null;

        if (isSrt) {
            if (sLine.indexOf("-->") !== -1 && aLine.indexOf("-->") !== -1) {
                sTime = parseSrtStartSeconds(sLine);
                aTime = parseSrtStartSeconds(aLine);
            }
        } else {
            if (sLine.indexOf("Dialogue:") === 0 && aLine.indexOf("Dialogue:") === 0) {
                var sParts = sLine.substring(9).split(",");
                var aParts = aLine.substring(9).split(",");
                if (sParts.length > 2 && aParts.length > 2) {
                    sTime = parseAssTimeToSeconds(sParts[1]);
                    aTime = parseAssTimeToSeconds(aParts[1]);
                }
            }
        }

        if (sTime !== null && aTime !== null) {
            if (Math.abs(aTime - sTime) <= maxDeltaSec) {
                outLines.push(aLine);
                keptAudio++;
            } else {
                outLines.push(sLine);
                keptSub++;
            }
        } else {
            outLines.push(sLine);
        }
    }

    if (keptAudio > 0 && keptSub > 0) {
        mp.utils.write_file("file://" + audioPath, outLines.join("\n"));
    }

    return { ok: true, keptAudio: keptAudio, keptSub: keptSub };
}

function loadSyncedSubTrack(filePath, tagSubstring) {
    mp.set_property_number("sub-delay", 0);
    var currentTracks = mp.get_property_native("track-list") || [];
    for (var ti = 0; ti < currentTracks.length; ti++) {
        if (currentTracks[ti].type === "sub" && currentTracks[ti].external &&
            currentTracks[ti]["external-filename"] &&
            currentTracks[ti]["external-filename"].indexOf(tagSubstring) !== -1) {
            mp.commandv("sub-remove", currentTracks[ti].id);
        }
    }
    mp.commandv("sub-add", filePath);
    mp.set_property_number("sub-delay", 0);
}

function alassSyncPrimary() {
    if (isMergedTrackActive()) {
        notify("Subtitles are already merged! Press ctrl+s or ctrl+alt+shift+s to unmerge first.", 4);
        return;
    }

    var sid = mp.get_property_number("sid");
    if (!sid) {
        notify("Please select a Primary subtitle track first!", 4);
        return;
    }

    var tracks = mp.get_property_native("track-list");
    if (!tracks) return;

    function isSignsTrack(t) {
        var title = (t.title || "").toLowerCase();
        var extName = (t["external-filename"] || "").toLowerCase();
        return title.indexOf("sign") !== -1 || title.indexOf("song") !== -1 ||
               extName.indexOf("sign") !== -1 || extName.indexOf("song") !== -1;
    }

    function isExcludedRefTrack(t) {
        var fn = (t["external-filename"] || "").toLowerCase();
        return fn.indexOf("temp_alass_") !== -1 || fn.indexOf("merged_live.ass") !== -1 || fn.indexOf("jimaku_live_track") !== -1;
    }

    var rawSecSid = mp.get_property_number("secondary-sid");
    var secSid = null;
    if (rawSecSid) {
        for (var i = 0; i < tracks.length; i++) {
            if (tracks[i].type === "sub" && tracks[i].id === rawSecSid && !isSignsTrack(tracks[i]) && !isExcludedRefTrack(tracks[i])) {
                secSid = rawSecSid;
                break;
            }
        }
    }

    if (!secSid) {
        // Auto-detect full English dialogue track (explicitly skipping Signs/Songs tracks)
        for (var i = 0; i < tracks.length; i++) {
            if (tracks[i].type === "sub" && tracks[i].id !== sid && !isSignsTrack(tracks[i]) && !isExcludedRefTrack(tracks[i])) {
                var title = (tracks[i].title || "").toLowerCase();
                var extName = (tracks[i]["external-filename"] || "").toLowerCase();
                var lang = (tracks[i].lang || "").toLowerCase();

                if (lang.indexOf("eng") !== -1 || lang.indexOf("en") !== -1 ||
                    title.indexOf("english") !== -1 || title.indexOf("eng") !== -1 ||
                    extName.indexOf(".en.") !== -1 || extName.indexOf("english") !== -1 || extName.indexOf("eng") !== -1) {
                    secSid = tracks[i].id;
                    break;
                }
            }
        }
        // Fallback to any non-signs, non-temp dialogue track
        if (!secSid) {
            for (var i = 0; i < tracks.length; i++) {
                if (tracks[i].type === "sub" && tracks[i].id !== sid && !isSignsTrack(tracks[i]) && !isExcludedRefTrack(tracks[i])) {
                    secSid = tracks[i].id;
                    break;
                }
            }
        }
    }

    var pTrack = null, sTrack = null;
    var jimakuOrigTrack = null;
    var internalSubCount = 0;

    for (var i = 0; i < tracks.length; i++) {
        if (tracks[i].type === "sub") {
            var trackInfo = { external: tracks[i].external, filename: tracks[i]["external-filename"], si: internalSubCount };
            if (tracks[i].id === sid) {
                pTrack = trackInfo;
            }
            if (secSid && tracks[i].id === secSid) {
                sTrack = trackInfo;
            }
            if (tracks[i].external && tracks[i]["external-filename"] &&
                tracks[i]["external-filename"].indexOf("jimaku_live_track") !== -1) {
                jimakuOrigTrack = trackInfo;
            }
            if (!tracks[i].external) internalSubCount++;
        }
    }

    // If re-running F11 while an alass-generated track is active, align from the original Jimaku track if still loaded
    if (pTrack && pTrack.external && pTrack.filename &&
        pTrack.filename.indexOf("temp_alass_") !== -1 && jimakuOrigTrack) {
        pTrack = jimakuOrigTrack;
    }

    if (!pTrack) {
        notify("Could not resolve Primary subtitle track.", 4);
        return;
    }

    var videoPath = mp.get_property("path");
    if (!videoPath || videoPath.indexOf("http") === 0) {
        notify("Cannot align subtitles from a web stream!", 4);
        return;
    }

    if (!videoPath.match(/^([a-zA-Z]:|[\\/])/)) {
        var wd = mp.get_property("working-directory");
        if (wd) videoPath = wd + "/" + videoPath;
    }

    var alassBin = getAlassExecutable();
    var ffmpegBin = getFFmpegExecutable();

    var tempP = save_path + "temp_primary.ass";
    var tempS = save_path + "temp_secondary.ass";

    var refPath = sTrack ? (sTrack.external ? sTrack.filename : tempS) : null;
    var targetPath = pTrack.external ? pTrack.filename : tempP;

    var extMatch = (targetPath || "").match(/\.[a-zA-Z0-9]+$/);
    var targetExt = extMatch ? extMatch[0].toLowerCase() : ".ass";
    var subOut = save_path + "temp_alass_sub" + targetExt;
    var audioOut = save_path + "temp_alass_audio" + targetExt;
    var audioWav = save_path + "temp_alass_audio.wav";

    var ffmpegArgs = [ffmpegBin, "-y", "-v", "error"];
    var needsExtraction = false;
    var inputs = [];

    function addExtractionInput(path) {
        for (var idx = 0; idx < inputs.length; idx++) {
            if (inputs[idx] === path) return idx;
        }
        ffmpegArgs.push("-i", path);
        inputs.push(path);
        return inputs.length - 1;
    }

    if (sTrack && !sTrack.external) {
        var vIdx = addExtractionInput(videoPath);
        ffmpegArgs.push("-map", vIdx + ":s:" + sTrack.si, tempS);
        needsExtraction = true;
    }

    if (!pTrack.external) {
        var vIdx2 = addExtractionInput(videoPath);
        ffmpegArgs.push("-map", vIdx2 + ":s:" + pTrack.si, tempP);
        needsExtraction = true;
    }

    var logBuffer = "";
    function runAlassStage(stageLabel, stageRef, stageOut, cb) {
        mp.command_native_async({
            name: "subprocess",
            capture_stdout: true,
            capture_stderr: true,
            args: [alassBin, "-g", stageRef, targetPath, stageOut]
        }, function(success, result, error) {
            logBuffer += "[" + new Date().toISOString() + "] Alass (" + stageLabel + "):\n" +
                "  Ref: " + stageRef + "\n" +
                "  Target: " + targetPath + "\n" +
                "  Output: " + stageOut + "\n" +
                "  Status: " + (result ? result.status : "null") + "\n" +
                "  Stdout:\n" + (result && result.stdout ? result.stdout : "") + "\n" +
                "  Stderr:\n" + (result && result.stderr ? result.stderr : "") + "\n";
            try {
                mp.utils.write_file("file://" + save_path + "alass_debug.log", logBuffer);
            } catch(e) {}

            if (!success || !result || result.status !== 0) {
                cb(false, [], extractAlassError(result, error));
                return;
            }
            var rawOut = result.stdout || "";
            var tailOut = rawOut.length > 4096 ? rawOut.slice(-4096) : rawOut;
            var blocks = parseAlassBlocks(tailOut);
            logBuffer += "[" + new Date().toISOString() + "] Parsed " + blocks.length + " blocks for " + stageLabel + "\n";
            try { mp.utils.write_file("file://" + save_path + "alass_debug.log", logBuffer); } catch(e) {}
            cb(true, blocks, null);
        });
    }

    function runAudioStage(subBlocks) {
        logBuffer += "[" + new Date().toISOString() + "] Starting FFmpeg audio decode...\n";
        try { mp.utils.write_file("file://" + save_path + "alass_debug.log", logBuffer); } catch(e) {}
        mp.command_native_async({
            name: "subprocess",
            capture_stdout: true,
            capture_stderr: true,
            args: [ffmpegBin, "-y", "-v", "error", "-i", videoPath, "-vn", "-ac", "1", "-ar", "8000", "-f", "wav", audioWav]
        }, function(aSuccess, aResult, aError) {
            logBuffer += "[" + new Date().toISOString() + "] FFmpeg audio decode finished (status=" + (aResult ? aResult.status : "null") + ")\n";
            try { mp.utils.write_file("file://" + save_path + "alass_debug.log", logBuffer); } catch(e) {}
            if (!aSuccess || !aResult || aResult.status !== 0) {
                var wavErr = (aResult && aResult.stderr ? aResult.stderr.trim() : aError) || "Audio decode failed";
                print("[Dual Subs] Audio decode error: " + wavErr);
                if (!subBlocks || subBlocks.length === 0) {
                    notify("Alass audio extraction failed!", 4);
                } else {
                    notify("Kept Sub Sync (Audio decode failed)", 4);
                }
                return;
            }

            runAlassStage("Audio-VAD", audioWav, audioOut, function(ok, audioBlocks, err) {
                if (!ok || audioBlocks.length === 0) {
                    if (subBlocks && subBlocks.length > 0) {
                        notify("Kept Sub Sync (Audio VAD found no match)", 4);
                    } else {
                        notify("Alass alignment failed! (" + (err || "No match") + ")", 5);
                    }
                    return;
                }

                var aMain = audioBlocks[0].delay;
                var splitTag = audioBlocks.length > 1 ? ", " + audioBlocks.length + " splits" : "";

                if (subBlocks && subBlocks.length > 0) {
                    var hybrid = mergeAlassHybrid(subOut, audioOut, targetExt, 1.5);
                    if (!hybrid.ok) {
                        notify("Kept Sub Sync (Hybrid check failed: " + hybrid.reason + ")", 5);
                        return;
                    }
                    if (hybrid.keptAudio === 0) {
                        notify("Kept Sub Sync (Audio disagreed on all " + hybrid.keptSub + " lines > 1.5s)", 5);
                        return;
                    }
                    loadSyncedSubTrack(audioOut, "temp_alass_audio");
                    if (hybrid.keptSub === 0) {
                        notify("Audio Synced (" + (aMain > 0 ? "+" : "") + aMain.toFixed(2) + "s | " + hybrid.keptAudio + " lines" + splitTag + ")", 5);
                    } else {
                        notify("Hybrid Audio Sync (" + hybrid.keptAudio + " audio, " + hybrid.keptSub + " sub-fallback)", 5);
                    }
                } else {
                    loadSyncedSubTrack(audioOut, "temp_alass_audio");
                    notify("Audio Synced (" + (aMain > 0 ? "+" : "") + aMain.toFixed(2) + "s" + splitTag + ")", 5);
                }
            });
        });
    }

    function startPipeline() {
        if (refPath) {
            notify("Syncing via reference subs...", 2);
            runAlassStage("Sub-to-Sub", refPath, subOut, function(ok, subBlocks, err) {
                if (ok && subBlocks.length > 0) {
                    logBuffer += "[" + new Date().toISOString() + "] Calling loadSyncedSubTrack(subOut)...\n";
                    try { mp.utils.write_file("file://" + save_path + "alass_debug.log", logBuffer); } catch(e) {}
                    loadSyncedSubTrack(subOut, "temp_alass_sub");
                    logBuffer += "[" + new Date().toISOString() + "] Returned from loadSyncedSubTrack(subOut)\n";
                    try { mp.utils.write_file("file://" + save_path + "alass_debug.log", logBuffer); } catch(e) {}
                    var sMain = subBlocks[0].delay;
                    var sSplit = subBlocks.length > 1 ? ", " + subBlocks.length + " splits" : "";
                    notify("Sub Synced (" + (sMain > 0 ? "+" : "") + sMain.toFixed(2) + "s" + sSplit + ") — Refining via audio...", 4);
                    runAudioStage(subBlocks);
                } else {
                    if (err) print("[Dual Subs] Sub-to-Sub alass error: " + err);
                    notify("Sub sync failed — trying audio VAD...", 3);
                    runAudioStage(null);
                }
            });
        } else {
            notify("No secondary sub — syncing via audio VAD...", 4);
            runAudioStage(null);
        }
    }

    if (needsExtraction) {
        notify("Extracting subtitle tracks for alass...", 2);
        mp.command_native_async({
            name: "subprocess",
            capture_stdout: true,
            capture_stderr: true,
            args: ffmpegArgs
        }, function(success, result, error) {
            if (success && result && result.status === 0) {
                startPipeline();
            } else {
                notify("FFmpeg subtitle extraction failed before alass.", 5);
                if (result && result.stderr) print("[Dual Subs] Extraction stderr: " + result.stderr);
            }
        });
    } else {
        startPipeline();
    }
}

// 4. FFmpeg Smart Probe Engine
function getFFmpegExecutable() {
    if (options.ffmpeg_path && mp.utils && mp.utils.file_info(options.ffmpeg_path)) {
        return options.ffmpeg_path;
    }

    var candidates = [
        "~~/alass-windows64/bin/ffmpeg.exe",
        "~~/utils/ffmpeg.exe",
        "~~/ffmpeg.exe",
        "~~/utils/ffmpeg",
        "~~/ffmpeg"
    ];

    for (var i = 0; i < candidates.length; i++) {
        var expanded = mp.command_native(["expand-path", candidates[i]]);
        if (mp.utils && mp.utils.file_info(expanded)) {
            return expanded;
        }
    }

    return "ffmpeg";
}

// Helper: Parse ASS Format: header line to get column indices
function parseAssFormat(line) {
    var cols = line.substring(line.indexOf(":") + 1).split(",");
    var map = { style: 3, actor: 4, text: 9 };
    for (var i = 0; i < cols.length; i++) {
        var c = cols[i].trim().toLowerCase();
        if (c === "style") map.style = i;
        if (c === "name" || c === "actor") map.actor = i;
        if (c === "text") map.text = i;
    }
    return map;
}

// Helper: Check if text content matches sign patterns (ALL CAPS, dashes, title keywords)
function isTextSignLike(str) {
    var s = str.replace(/\{[^}]+\}/g, "").trim();
    if (!s) return false;

    if (/^[—\-\[\]\(\)\|\=○•★☆#]/i.test(s) || /[—\-\[\]\(\)\|\=○•★☆#]$/i.test(s)) return true;
    if (/\b(season|episode|ep\b|part|chapter|act)\b/i.test(s)) return true;

    var alphaOnly = s.replace(/[^a-zA-Z]/g, "");
    if (alphaOnly.length >= 3) {
        var upperCount = alphaOnly.replace(/[^A-Z]/g, "").length;
        if (upperCount / alphaOnly.length > 0.8) return true;
    }

    return false;
}

// Helper to determine if a secondary track event line is a Sign or Song
function isSignOrSongLine(line, formatMap) {
    if (line.indexOf("Dialogue:") !== 0) return true;
    
    var content = line.substring(9).trim();
    var parts = content.split(',');
    
    var styleIdx = (formatMap && formatMap.style !== undefined) ? formatMap.style : 3;
    var actorIdx = (formatMap && formatMap.actor !== undefined) ? formatMap.actor : 4;
    var textIdx = (formatMap && formatMap.text !== undefined) ? formatMap.text : 9;

    if (parts.length <= styleIdx) return true;

    var styleName = (parts[styleIdx] || "").trim().toLowerCase();
    var actorName = (parts.length > actorIdx ? parts[actorIdx] : "").trim().toLowerCase();
    var textCol = parts.slice(textIdx).join(',');

    // 1. Check Actor / Name field for explicit sign keywords (using word boundaries)
    var signActorRegex = /\b(text|sign|title|song|lyric|op\d*|ed\d*|opening|ending|typeset|caption|s&s|info|note)\b/i;
    if (signActorRegex.test(actorName)) return true;

    // 2. Strong explicit sign tags (positioning, vector drawing, clip, rotation, font spacing, inline font change)
    var hasExplicitSignTag = false;
    var signTagRegexes = [
        /\\pos\(/i, /\\move\(/i, /\\frz/i, /\\frx/i, /\\fry/i,
        /\\p[1-8]/i, /\\clip\(/i, /\\iclip\(/i, /\\org\(/i, /\\fax/i, /\\fay/i,
        /\\fn[^\}\\]+/i, /\\fsp/i
    ];
    for (var i = 0; i < signTagRegexes.length; i++) {
        if (signTagRegexes[i].test(textCol)) {
            hasExplicitSignTag = true;
            break;
        }
    }
    if (hasExplicitSignTag) return true;

    // 3. Fades + Custom styling combinations
    var hasFade = /\\fad\(/i.test(textCol) || /\\fade\(/i.test(textCol);
    var hasColorOverride = /\\c&/i.test(textCol) || /\\1c&/i.test(textCol) || /\\3c&/i.test(textCol);
    if (hasFade && (hasColorOverride || styleName.indexOf("default") === -1)) return true;

    // 4. Alignment tags: \an1, \an3, \an4, \an5, \an6, \an7, \an9 are ALWAYS signs
    // \an8 (top center) is only a sign if it has extra styling (color/font/fade), avoiding overlap dialogue false positives
    var anMatch = textCol.match(/\\an([1-9])/);
    if (anMatch) {
        var anVal = parseInt(anMatch[1], 10);
        if (anVal !== 2 && anVal !== 8) return true;
        if (anVal === 8 && (hasColorOverride || hasFade || /\\fs/i.test(textCol))) return true;
    }

    // 5. Style-based checks with word boundaries (avoids 'op' matching 'top' in 'Default - Top')
    if (styleName === "bottomcenter") return false;

    if (styleName === "topcenter") {
        return isTextSignLike(textCol);
    }

    var signStyleRegex = /\b(sign|title|song|lyric|op\d*|ed\d*|opening|ending|insert|typeset|s&s|logo|chapter|caption)\b/i;
    if (signStyleRegex.test(styleName)) return true;

    var dialogueStyleRegex = /\b(main|default|flashback|italic|overlap|dialogue|top|bottom|narrator|thought)\b/i;
    if (dialogueStyleRegex.test(styleName)) return false;

    return false;
}

// 5. Pure JavaScript Lightning-Fast Scaling Engine (~15ms)
function fastScaleAssInPlace(filePath, multiplier) {
    var text = mp.utils.read_file(filePath);
    if (!text) return false;

    var lines = text.split(/\r?\n/);
    var newLines = [];
    var inEvents = false;
    var styleIdx = 3;

    for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var trimmed = line.trim();

        if (trimmed === "[Events]") {
            inEvents = true;
            newLines.push(line);
            continue;
        }
        if (trimmed.indexOf("[") === 0 && trimmed !== "[Events]") {
            inEvents = false;
        }

        if (line.indexOf("Style:") === 0) {
            var content = line.substring(6).trim();
            var parts = content.split(',');
            var styleName = parts[0].trim();

            if (styleName.indexOf("Sec_") !== 0 && styleName.indexOf("noresize") === -1) {
                if (parts.length > 2) {
                    parts[2] = Math.round(parseFloat(parts[2]) * multiplier).toString();
                    if (parts.length > 16) parts[16] = (parseFloat(parts[16]) * multiplier).toFixed(1);
                    if (parts.length > 17) parts[17] = (parseFloat(parts[17]) * multiplier).toFixed(1);
                    line = "Style: " + parts.join(',');
                }
            }
        }

        if (inEvents && line.indexOf("Format:") === 0) {
            var fCols = line.substring(line.indexOf(":") + 1).split(",");
            for (var idx = 0; idx < fCols.length; idx++) {
                if (fCols[idx].trim().toLowerCase() === "style") styleIdx = idx;
            }
            newLines.push(line);
            continue;
        }

        if (inEvents && line.indexOf("Dialogue:") === 0) {
            var content = line.substring(9).trim();
            var parts = content.split(',');
            if (parts.length > styleIdx) {
                var lineStyle = parts[styleIdx].trim();
                if (lineStyle.indexOf("Sec_") !== 0 && lineStyle.indexOf("noresize") === -1) {
                    line = line.replace(/\\fs(\d+(?:\.\d+)?)/g, function(m, num) {
                        return "\\fs" + Math.round(parseFloat(num) * multiplier).toString();
                    });
                    line = line.replace(/\\bord(\d+(?:\.\d+)?)/g, function(m, num) {
                        return "\\bord" + (parseFloat(num) * multiplier).toFixed(1);
                    });
                    line = line.replace(/\\shad(\d+(?:\.\d+)?)/g, function(m, num) {
                        return "\\shad" + (parseFloat(num) * multiplier).toFixed(1);
                    });
                }
            }
        }

        newLines.push(line);
    }

    mp.utils.write_file("file://" + filePath, newLines.join("\n"));

    var tracks = mp.get_property_native("track-list");
    var baseName = filePath.replace(/^.*[\\/]/, "");
    var activeId = -1;
    if (tracks) {
        for (var t = 0; t < tracks.length; t++) {
            if (tracks[t].external && tracks[t].selected && tracks[t]["external-filename"] && tracks[t]["external-filename"].indexOf(baseName) !== -1) {
                activeId = tracks[t].id;
                break;
            }
        }
    }
    try {
        if (activeId !== -1) {
            mp.commandv("sub-reload", activeId);
        } else {
            mp.commandv("sub-reload");
        }
    } catch(e) {
        if (activeId !== -1) {
            mp.commandv("sub-remove", activeId);
        }
        mp.commandv("sub-add", filePath);
    }
    return true;
}

function getActiveExternalAssPath() {
    var tracks = mp.get_property_native("track-list");
    if (!tracks) return null;
    for (var i = 0; i < tracks.length; i++) {
        if (tracks[i].type === "sub" && tracks[i].selected && tracks[i].external && tracks[i]["external-filename"]) {
            var fn = tracks[i]["external-filename"];
            if (fn.toLowerCase().indexOf(".ass") !== -1 || fn.toLowerCase().indexOf(".ssa") !== -1) return fn;
        }
    }
    return null;
}
var getActiveMergedTrackPath = getActiveExternalAssPath;

function isMergedTrackActive() {
    var tracks = mp.get_property_native("track-list");
    if (!tracks) return false;
    for (var i = 0; i < tracks.length; i++) {
        if (tracks[i].type === "sub" && tracks[i].selected && tracks[i].external && tracks[i]["external-filename"]) {
            var fn = tracks[i]["external-filename"];
            if (fn.toLowerCase().indexOf("merged_live.ass") !== -1) {
                return true;
            }
        }
    }
    return false;
}

function handleSmartScale(multiplier) {
    var activePath = getActiveExternalAssPath();
    if (activePath) {
        if (fastScaleAssInPlace(activePath, multiplier)) {
            mp.set_property("sub-ass-override", "no");
        }
    } else {
        mp.set_property("sub-ass-override", "scale");
        mp.commandv("add", "sub-scale", multiplier > 1 ? 0.1 : -0.1);
    }
}

function mergeSubtitles(signsOnly) {
    signsOnly = !!signsOnly;
    var tracks = mp.get_property_native("track-list");
    var isCurrentlyMerged = false;
    var mergedTrackId = -1;

    for (var i = 0; i < tracks.length; i++) {
        if (tracks[i].type === "sub" && tracks[i].selected && tracks[i].external && 
            tracks[i]["external-filename"] && tracks[i]["external-filename"].indexOf("merged_live.ass") !== -1) {
            isCurrentlyMerged = true;
            mergedTrackId = tracks[i].id;
        }
    }

    if (isCurrentlyMerged) {
        mp.commandv("sub-remove", mergedTrackId);
        notify("Merged Subs Disabled! Restored default tracks.");
        return;
    }

    var sid = mp.get_property_number("sid");
    var secSid = mp.get_property_number("secondary-sid");

    if (!sid) {
        notify("Please select a Primary subtitle track first!");
        return;
    }

    if (!secSid) {
        if (signsOnly) {
            for (var i = 0; i < tracks.length; i++) {
                if (tracks[i].type === "sub" && tracks[i].id !== sid) {
                    var title = (tracks[i].title || "").toLowerCase();
                    var extName = (tracks[i]["external-filename"] || "").toLowerCase();
                    var lang = (tracks[i].lang || "").toLowerCase();

                    if (lang.indexOf("eng") !== -1 || lang.indexOf("en") !== -1 ||
                        title.indexOf("english") !== -1 || title.indexOf("eng") !== -1 ||
                        extName.indexOf(".en.") !== -1 || extName.indexOf("english") !== -1 || extName.indexOf("eng") !== -1) {
                        secSid = tracks[i].id;
                        mp.set_property_number("secondary-sid", secSid);
                        notify("Auto-detected English track: " + (tracks[i].title || tracks[i].lang || "Track " + secSid));
                        break;
                    }
                }
            }
            if (!secSid) {
                for (var i = 0; i < tracks.length; i++) {
                    if (tracks[i].type === "sub" && tracks[i].id !== sid) {
                        secSid = tracks[i].id;
                        mp.set_property_number("secondary-sid", secSid);
                        notify("Auto-detected Secondary track: " + (tracks[i].title || "Track " + secSid));
                        break;
                    }
                }
            }
        } else {
            for (var i = 0; i < tracks.length; i++) {
                if (tracks[i].type === "sub" && tracks[i].id !== sid) {
                    var title = (tracks[i].title || "").toLowerCase();
                    var extName = (tracks[i]["external-filename"] || "").toLowerCase();

                    if (title.indexOf("sign") !== -1 || title.indexOf("song") !== -1 ||
                        extName.indexOf("sign") !== -1 || extName.indexOf("song") !== -1) {
                        secSid = tracks[i].id;
                        mp.set_property_number("secondary-sid", secSid);
                        notify("Auto-detected Signs track: " + (tracks[i].title || "Track " + secSid));
                        break;
                    }
                }
            }
        }
    }

    if (!secSid) {
        notify("No secondary track found. Please select manually!");
        return;
    }

    var pTrack = null, sTrack = null;
    var internalSubCount = 0;

    for (var i = 0; i < tracks.length; i++) {
        if (tracks[i].type === "sub") {
            if (tracks[i].id === sid) {
                pTrack = { external: tracks[i].external, filename: tracks[i]["external-filename"], si: internalSubCount };
            }
            if (tracks[i].id === secSid) {
                sTrack = { external: tracks[i].external, filename: tracks[i]["external-filename"], si: internalSubCount };
            }
            if (!tracks[i].external) internalSubCount++;
        }
    }

    if (!pTrack || !sTrack) return;

    var videoPath = mp.get_property("path");
    if (!videoPath || videoPath.indexOf("http") === 0) {
        notify("Cannot extract subs from a web stream!");
        return;
    }

    if (!videoPath.match(/^([a-zA-Z]:|[\\/])/)) {
        var wd = mp.get_property("working-directory");
        if (wd) videoPath = wd + "/" + videoPath;
    }

    var tempP = save_path + "temp_primary.ass";
    var tempS = save_path + "temp_secondary.ass";
    var mergedFile = save_path + "merged_live.ass";

    var ffmpegBin = getFFmpegExecutable();
    var ffmpegArgs = [ffmpegBin, "-y", "-v", "error"];
    var needsExtraction = false;
    var inputs = [];

    function addInput(path) {
        for (var idx = 0; idx < inputs.length; idx++) {
            if (inputs[idx] === path) return idx;
        }
        ffmpegArgs.push("-i", path);
        inputs.push(path);
        return inputs.length - 1;
    }

    // Capture active sub-delay on Primary track to bake directly into Primary lines
    var primarySubDelay = mp.get_property_number("sub-delay") || 0;

    // 1. Process Primary Track
    if (!pTrack.external) {
        var vIdx = addInput(videoPath);
        ffmpegArgs.push("-map", vIdx + ":s:" + pTrack.si, tempP);
        needsExtraction = true;
    } else {
        var isAssP = pTrack.filename && pTrack.filename.toLowerCase().indexOf(".ass") !== -1;
        if (!isAssP) {
            var pIdx = addInput(pTrack.filename);
            ffmpegArgs.push("-map", pIdx + ":0", tempP);
            needsExtraction = true;
        } else {
            tempP = pTrack.filename;
        }
    }

    // 2. Process Secondary Track
    if (!sTrack.external) {
        var vIdx = addInput(videoPath);
        ffmpegArgs.push("-map", vIdx + ":s:" + sTrack.si, tempS);
        needsExtraction = true;
    } else {
        var isAssS = sTrack.filename && sTrack.filename.toLowerCase().indexOf(".ass") !== -1;
        if (!isAssS) {
            var sIdx = addInput(sTrack.filename);
            ffmpegArgs.push("-map", sIdx + ":0", tempS);
            needsExtraction = true;
        } else {
            tempS = sTrack.filename;
        }
    }

    function executeMerge() {
        var pText = mp.utils.read_file(tempP);
        var sText = mp.utils.read_file(tempS);

        if (!pText || !sText) {
            notify("Failed to read subtitle files for merging.");
            return;
        }

        // 3. Filter secondary track if Signs & Songs mode is active
        if (signsOnly) {
            var sLines = sText.split(/\r?\n/);
            var filteredSLines = [];
            var sInEvents = false;
            var sFormatMap = { style: 3, text: 9 };

            for (var i = 0; i < sLines.length; i++) {
                var line = sLines[i];
                var trimmed = line.trim();

                if (trimmed.indexOf("Format:") === 0 && sInEvents) {
                    sFormatMap = parseAssFormat(trimmed);
                    filteredSLines.push(line);
                    continue;
                }

                if (trimmed === "[Events]") { sInEvents = true; filteredSLines.push(line); continue; }
                if (trimmed.indexOf("[") === 0 && trimmed !== "[Events]") { sInEvents = false; filteredSLines.push(line); continue; }

                if (sInEvents && trimmed.indexOf("Dialogue:") === 0) {
                    if (isSignOrSongLine(trimmed, sFormatMap)) {
                        filteredSLines.push(line);
                    }
                } else {
                    filteredSLines.push(line);
                }
            }
            sText = filteredSLines.join("\n");
        }

        // 4. Calculate resolution canvas scaling ratio
        var getResY = function(txt) {
            var m = txt.match(/PlayResY:\s*(\d+)/i);
            return m ? parseFloat(m[1]) : 288;
        };
        var pResY = getResY(pText);
        var sResY = getResY(sText);
        var scale = sResY / pResY;

        // 5. Prefix secondary track styles and dialogue lines with "Sec_"
        var sSecLines = sText.split(/\r?\n/);
        var sInStyles = false;
        var sInEvents2 = false;
        var sFormatMap2 = { style: 3, text: 9 };
        var newSLines = [];

        for (var i = 0; i < sSecLines.length; i++) {
            var line = sSecLines[i];
            var trimmed = line.trim();

            if (trimmed === "[V4+ Styles]") { sInStyles = true; sInEvents2 = false; newSLines.push(line); continue; }
            if (trimmed === "[Events]") { sInEvents2 = true; sInStyles = false; newSLines.push(line); continue; }
            if (trimmed.indexOf("[") === 0) { sInStyles = false; sInEvents2 = false; newSLines.push(line); continue; }

            if (sInStyles && trimmed.indexOf("Style:") === 0) {
                var content = trimmed.substring(6).trim();
                var parts = content.split(',');
                if (parts.length > 0) {
                    parts[0] = "Sec_" + parts[0].trim();
                    newSLines.push("Style: " + parts.join(','));
                } else {
                    newSLines.push(line);
                }
                continue;
            }

            if (sInEvents2 && trimmed.indexOf("Format:") === 0) {
                sFormatMap2 = parseAssFormat(trimmed);
                newSLines.push(line);
                continue;
            }

            if (sInEvents2 && trimmed.indexOf("Dialogue:") === 0) {
                var content = trimmed.substring(9).trim();
                var parts = content.split(',');
                if (parts.length > sFormatMap2.style) {
                    parts[sFormatMap2.style] = "Sec_" + parts[sFormatMap2.style].trim();
                    newSLines.push("Dialogue: " + parts.join(','));
                } else {
                    newSLines.push(line);
                }
                continue;
            }

            newSLines.push(line);
        }
        sText = newSLines.join("\n");

        // 6. Process and scale Primary Dialogue styles + bake primarySubDelay into timestamps
        var pStyles = [];
        var pEvents = [];
        var pLines = pText.split(/\r?\n/);
        var inStyles = false;
        var inEvents = false;
        var pFormatMap = { style: 3, text: 9 };
        var hasLayer = true; 

        for (var i = 0; i < pLines.length; i++) {
            var line = pLines[i].trim();
            if (line === "[V4+ Styles]") { inStyles = true; inEvents = false; continue; }
            if (line === "[Events]") { inEvents = true; inStyles = false; continue; }
            if (line.indexOf("[") === 0) { inStyles = false; inEvents = false; continue; }

            if (inStyles && line.indexOf("Style:") === 0) {
                var content = line.substring(6).trim();
                var parts = content.split(',');
                if (parts.length > 2) {
                    parts[2] = Math.round(parseFloat(parts[2]) * scale).toString();
                    if (parts.length > 16) parts[16] = (parseFloat(parts[16]) * scale).toFixed(1);
                    if (parts.length > 17) parts[17] = (parseFloat(parts[17]) * scale).toFixed(1);
                    if (parts.length > 19) parts[19] = Math.round(parseFloat(parts[19]) * scale).toString();
                    if (parts.length > 20) parts[20] = Math.round(parseFloat(parts[20]) * scale).toString();
                    if (parts.length > 21) parts[21] = Math.round(parseFloat(parts[21]) * scale).toString();
                    pStyles.push("Style: " + parts.join(','));
                }
            }

            if (inEvents && line.indexOf("Format:") === 0) {
                hasLayer = line.toLowerCase().indexOf("layer") !== -1;
                pFormatMap = parseAssFormat(line);
            }

            if (inEvents && line.indexOf("Dialogue:") === 0) {
                var content = line.substring(9).trim();
                if (!hasLayer) content = "0," + content; 
                
                var parts = content.split(',');
                if (parts.length >= 10) {
                    // Bake active primary sub delay into Primary Dialogue Start and End timestamps
                    if (primarySubDelay !== 0) {
                        var startSec = parseAssTimeToSeconds(parts[1]);
                        var endSec = parseAssTimeToSeconds(parts[2]);
                        if (startSec !== null && endSec !== null) {
                            parts[1] = secondsToAssTime(startSec + primarySubDelay);
                            parts[2] = secondsToAssTime(endSec + primarySubDelay);
                        }
                    }

                    // Scale per-event MarginL (col 5), MarginR (col 6), and MarginV (col 7)
                    if (scale !== 1.0) {
                        var mL = parseFloat(parts[5]);
                        if (!isNaN(mL) && mL !== 0) parts[5] = Math.round(mL * scale).toString();
                        var mR = parseFloat(parts[6]);
                        if (!isNaN(mR) && mR !== 0) parts[6] = Math.round(mR * scale).toString();
                        var mV = parseFloat(parts[7]);
                        if (!isNaN(mV) && mV !== 0) parts[7] = Math.round(mV * scale).toString();
                    }

                    var dataCols = parts.slice(0, 9);
                    var textCol = parts.slice(9).join(',');
                    
                    textCol = textCol.replace(/\\fs(\d+(?:\.\d+)?)/g, function(m, num) { return "\\fs" + (parseFloat(num) * scale).toFixed(1); });
                    textCol = textCol.replace(/\\pos\(([^,]+),([^\)]+)\)/g, function(m, x, y) { return "\\pos(" + (parseFloat(x) * scale).toFixed(1) + "," + (parseFloat(y) * scale).toFixed(1) + ")"; });
                    textCol = textCol.replace(/\\move\(([^,]+),([^,]+),([^,]+),([^\)]+)\)/g, function(m, x1, y1, x2, y2) {
                        return "\\move(" + (parseFloat(x1) * scale).toFixed(1) + "," + (parseFloat(y1) * scale).toFixed(1) + "," + (parseFloat(x2) * scale).toFixed(1) + "," + (parseFloat(y2) * scale).toFixed(1) + ")";
                    });
                    
                    pEvents.push("Dialogue: " + dataCols.join(',') + "," + textCol);
                }
            }
        }

        // 7. Inject scaled Primary Dialogue cleanly into Secondary file
        if (pStyles.length > 0) {
            sText = sText.replace(/(\[V4\+ Styles\][\s\S]*?)(?=\r?\n\[|$)/, "$1\n" + pStyles.join("\n"));
        }
        if (pEvents.length > 0) {
            sText = sText.replace(/(\[Events\][\s\S]*?)(?=\r?\n\[|$)/, "$1\n" + pEvents.join("\n"));
        }

        mp.utils.write_file("file://" + mergedFile, sText);
        mp.set_property("secondary-sid", "no");
        
        var vf = mp.get_property_native("vf") || [];
        for (var i = vf.length - 1; i >= 0; i--) {
            if (vf[i].label === "signs") vf.splice(i, 1);
        }
        mp.set_property_native("vf", vf);
        
        mp.commandv("sub-add", mergedFile);
        mp.set_property_number("sub-delay", 0); // Reset mpv global sub delay to 0 once baked!
        
        var msg = signsOnly ? "Merged & Filtered" : "Merged";
        if (primarySubDelay !== 0) {
            msg += " & retimed";
        }
        notify(msg);
    }

    if (needsExtraction) {
        notify("Processing Tracks... (This takes about 2 seconds)", 6);
        mp.command_native_async({ 
            name: "subprocess", 
            capture_stdout: true,
            capture_stderr: true,
            args: ffmpegArgs 
        }, function(success, result, error) {
            if (success && result && result.status === 0) {
                executeMerge();
            } else {
                var errCode = (result && result.status !== undefined) ? result.status : error;
                notify("FFmpeg Failed! Ensure FFmpeg is in PATH or mpv/utils/ (Err: " + errCode + ")", 8);
                print("[Dual Subs] FFmpeg stderr: " + (result && result.stderr ? result.stderr.trim() : "Unknown error"));
            }
        });
    } else {
        executeMerge();
    }
}

mp.add_key_binding("f11", "dual-subs-alass-sync", alassSyncPrimary);
mp.add_key_binding("f12", "dual-subs-sync-primary", syncFirstLineToCurrentPos);
mp.add_key_binding("ctrl+s", "burn-secondary-subs", function() { mergeSubtitles(false); });
mp.add_key_binding("ctrl+alt+shift+s", "burn-secondary-signs-only", function() { mergeSubtitles(true); });
mp.add_key_binding("ctrl+shift+alt+s", "burn-secondary-signs-only-alt", function() { mergeSubtitles(true); });

// Overwrite mpv's Shift+F / Shift+G keybindings for instant pure JS primary sub scaling when merged
mp.add_key_binding("G", "dual-subs-scale-up", function() { handleSmartScale(1.15); });
mp.add_key_binding("F", "dual-subs-scale-down", function() { handleSmartScale(0.85); });
