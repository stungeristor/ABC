let PRJ_ROOT = "./";
PRJ_ROOT = "https://stungeristor.github.io/ABC/";
const JSON_PREFIX = PRJ_ROOT + "_data";
const AUDIO_PREFIX = PRJ_ROOT + "_audio";
const THUMB_PREFIX = PRJ_ROOT + "_img";
const AUDIO_FILE_TYPE = ".m4a";

const ALPHABET_AUDIO_LINK = `${AUDIO_PREFIX}/alphabet_audio`;
const NUMBER_AUDIO_LINK = `${AUDIO_PREFIX}/number_audio`;
const DEFAULT_GAP = 500;

const JSON_WORD_PACK_SOURCES = [
    {
        json_link: `${JSON_PREFIX}/abc_pack.json`,
        audio_link: `${AUDIO_PREFIX}/abc_audio`,
        thumb_link: `${THUMB_PREFIX}/abc_thumb`
    },
    {
        json_link: `${JSON_PREFIX}/reader_pack.json`,
        audio_link: `${AUDIO_PREFIX}/reader_audio`,
        thumb_link: `${THUMB_PREFIX}/reader_thumb`
    }
];

const JSON_ALPHABET_SOURCES = `${JSON_PREFIX}/alphabet.json`;

let wordPackData = {};
let alphabetData = {};

const packSources = new Map();
const wordSources = new Map();

const wordAudioTypes = [
    { index: 0, label: "Word", className: "audio-00" },
    { index: 1, label: "Chorus", className: "audio-01" },
    { index: 2, label: "Wiggle", className: "audio-02" },
    { index: 3, label: "Sentence", className: "audio-03" }
];

const alphabetAudioTypes = [
    { index: 0, label: "Letter Name", className: "audio-letter-name" },
    { index: 1, label: "Short Phonic", className: "audio-short" },
    { index: 2, label: "Long Phonic", className: "audio-long" }
];

const AUDIO_TYPE_CLASSES = new Set([
    ...wordAudioTypes.map(t => t.className),
    ...alphabetAudioTypes.map(t => t.className),
    "audio-num",
    "audio-num-end"
]);

const audioPlayer = new Audio();

let currentButton = null;
let lastAudioButton = null;
let defaultAnchorButton = null;
let currentSegment = null;
let currentObjectUrl = null;
let playbackRequestId = 0;
let segmentStopTimer = null;
let segmentRafId = null;

let lastAudioTypeClass = null;
let lastAudioControlsParent = null;
let lastClickedControlsEl = null;
const parentCycleIndex = new WeakMap();

const DEFAULT_AUDIO_GAP_VALUE = 1000;
const DEFAULT_WORD_GAP_VALUE = 2000;
const SETTINGS_AUDIO_GAP_KEY = "__setting_default_audio_gap";
const SETTINGS_WORD_GAP_KEY = "__setting_default_word_gap";

let default_audio_gap = DEFAULT_AUDIO_GAP_VALUE;
let default_word_gap = DEFAULT_WORD_GAP_VALUE;

let autoPlayMode = null; // null | "full" | "last-type"
let autoPlayRunId = 0;
let autoPlayActiveBtn = null;
let autoPlayFinishResolver = null;

// =========================
// INDEXEDDB CACHE & SETTINGS
// =========================

const DB_NAME = "ABC_DB";
const DB_VERSION = 1;
const DB_STORE = "mediaBlobs";
let dbPromise = null;

function openMediaDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(DB_STORE)) {
                db.createObjectStore(DB_STORE);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    return dbPromise;
}

async function getCachedValue(key) {
    try {
        const db = await openMediaDB();
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(DB_STORE, "readonly");
            const store = tx.objectStore(DB_STORE);
            const req = store.get(key);
            req.onsuccess = () => resolve(req.result ?? null);
            req.onerror = () => reject(req.error);
        });
    } catch {
        return null;
    }
}

async function setCachedValue(key, value) {
    try {
        const db = await openMediaDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(DB_STORE, "readwrite");
            const store = tx.objectStore(DB_STORE);
            const req = store.put(value, key);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    } catch {
        // Ignore quota errors
    }
}

async function getCachedBlob(url) {
    const val = await getCachedValue(url);
    return val instanceof Blob ? val : null;
}

async function setCachedBlob(url, blob) {
    await setCachedValue(url, blob);
}

async function fetchAndCacheMedia(url) {
    const resolvedUrl = new URL(url, window.location.href).href;
    const cached = await getCachedBlob(resolvedUrl);
    if (cached instanceof Blob) return cached;
    const response = await fetch(resolvedUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    await setCachedBlob(resolvedUrl, blob);
    return blob;
}

function normalizeGapValue(raw, fallback) {
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 ? num : fallback;
}

async function loadSettingsFromDB() {
    const [savedAudioGap, savedWordGap] = await Promise.all([
        getCachedValue(SETTINGS_AUDIO_GAP_KEY),
        getCachedValue(SETTINGS_WORD_GAP_KEY)
    ]);

    const audioGapInput = document.querySelector("#default-audio-gap");
    const wordGapInput = document.querySelector("#default-word-gap");

    const audioGap = savedAudioGap !== null && savedAudioGap !== undefined
        ? normalizeGapValue(savedAudioGap, DEFAULT_AUDIO_GAP_VALUE)
        : normalizeGapValue(audioGapInput?.value, DEFAULT_AUDIO_GAP_VALUE);

    const wordGap = savedWordGap !== null && savedWordGap !== undefined
        ? normalizeGapValue(savedWordGap, DEFAULT_WORD_GAP_VALUE)
        : normalizeGapValue(wordGapInput?.value, DEFAULT_WORD_GAP_VALUE);

    default_audio_gap = audioGap;
    default_word_gap = wordGap;

    if (audioGapInput) audioGapInput.value = String(audioGap);
    if (wordGapInput) wordGapInput.value = String(wordGap);

    if (savedAudioGap === null || savedAudioGap === undefined) {
        await setCachedValue(SETTINGS_AUDIO_GAP_KEY, audioGap);
    }
    if (savedWordGap === null || savedWordGap === undefined) {
        await setCachedValue(SETTINGS_WORD_GAP_KEY, wordGap);
    }
}

// =========================
// DATA
// =========================

async function loadEndlessData() {
    wordPackData = {};
    alphabetData = {};
    packSources.clear();
    wordSources.clear();

    const packPromise = Promise.all(
        JSON_WORD_PACK_SOURCES.map(async source => {
            try {
                const response = await fetch(source.json_link);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const json = await response.json();
                if (!json || typeof json !== "object" || Array.isArray(json)) {
                    throw new Error("Invalid JSON object format");
                }
                return { source, json };
            } catch (error) {
                console.error(`Failed to load ${source.json_link}:`, error);
                return null;
            }
        })
    );

    const alphabetPromise = (async () => {
        try {
            const response = await fetch(JSON_ALPHABET_SOURCES);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const json = await response.json();
            if (!json || typeof json !== "object" || Array.isArray(json)) {
                throw new Error("Invalid JSON object format");
            }
            return json;
        } catch (error) {
            console.error(`Failed to load ${JSON_ALPHABET_SOURCES}:`, error);
            return {};
        }
    })();

    const [results, alphaJson] = await Promise.all([packPromise, alphabetPromise]);
    alphabetData = alphaJson;

    results.filter(Boolean).forEach(({ source, json }) => {
        Object.entries(json).forEach(([packName, wordsObj]) => {
            if (!wordsObj || typeof wordsObj !== "object" || Array.isArray(wordsObj)) return;
            if (!wordPackData[packName]) wordPackData[packName] = {};
            if (!packSources.has(packName)) packSources.set(packName, source);

            Object.entries(wordsObj).forEach(([word, timestamps]) => {
                wordPackData[packName][word] = timestamps;
                wordSources.set(`${packName}::${word}`, source);
            });
        });
    });

    renderPage();
    await loadSettingsFromDB();
}

function getWordTimestamps(word, packName) {
    if (packName && wordPackData[packName]?.[word]) return wordPackData[packName][word];
    for (const pack of Object.values(wordPackData)) {
        if (pack && word in pack) return pack[word];
    }
    return null;
}

function getWordSource(word, packName) {
    if (packName) return wordSources.get(`${packName}::${word}`) || packSources.get(packName);
    for (const [name, words] of Object.entries(wordPackData)) {
        if (word in words) return wordSources.get(`${name}::${word}`) || packSources.get(name);
    }
    return null;
}

function getAudioUrl(word, packName) {
    const source = getWordSource(word, packName);
    if (!source) return null;
    return `${source.audio_link}/${encodeURIComponent(word)}${AUDIO_FILE_TYPE}`;
}

function getThumbLink(word, packName) {
    const source = getWordSource(word, packName);
    return source?.thumb_link || null;
}

// =========================
// TIMESTAMPS
// =========================

function normalizeTimestamps(timestamps, length = 4) {
    if (!Array.isArray(timestamps)) return Array(length).fill(null);
    return Array.from({ length }, (_, i) => {
        const value = timestamps[i];
        return typeof value === "number" && Number.isFinite(value) ? value : null;
    });
}

function getSegmentRange(timestamps, index) {
    const startMs = timestamps[index];
    if (startMs === null) return null;

    let endSec = null;
    for (let i = index + 1; i < timestamps.length; i++) {
        if (timestamps[i] !== null) {
            endSec = Math.max(startMs, timestamps[i] - DEFAULT_GAP) / 1000;
            break;
        }
    }

    return { startSec: startMs / 1000, endSec };
}

// =========================
// THUMB HOVER
// =========================

let lastImageUrl;

async function showThumbHover(word, packName, audioBtn) {
    const thumbHover = document.querySelector("#thumb-hover");
    if (!thumbHover || !audioBtn) return;

    const thumbLink = getThumbLink(word, packName);
    if (!thumbLink) {
        hideThumbHover();
        return;
    }

    const fullWord = audioBtn.parentElement?.parentElement
        ?.closest(".full-word");
    if (!fullWord) {
        hideThumbHover();
        return;
    }

    const targetAudioBtn = fullWord.querySelector(".audio-btn");
    if (!targetAudioBtn) {
        hideThumbHover();
        return;
    }

    const details = audioBtn.closest("details");
    const summary = details?.querySelector("summary");
    if (!summary) {
        hideThumbHover();
        return;
    }

    const applyThumbPosition = () => {
        const fullWordRect = fullWord.getBoundingClientRect();
        const targetAudioBtnRect = targetAudioBtn.getBoundingClientRect();
        const summaryRect = summary.getBoundingClientRect();

        const scrollY = window.scrollY;
        const scrollX = window.scrollX;

        const width = targetAudioBtnRect.right - fullWordRect.left;
        const clampedWidth = Math.min(300, Math.max(180, width));
        const estimatedHeight = clampedWidth / 1.5;

        const spaceTop = fullWordRect.bottom - summaryRect.bottom;
        const useTopView = spaceTop < estimatedHeight;

        thumbHover.style.left = `${fullWordRect.left + scrollX}px`;
        thumbHover.style.width = `${width}px`;

        if (useTopView) {
            thumbHover.style.top = `${fullWordRect.top + scrollY}px`;
            thumbHover.style.transform = "none";

            thumbHover.classList.add("top-view");
            thumbHover.classList.remove("bottom-view");
        } else {
            thumbHover.style.top = `${fullWordRect.bottom + scrollY - estimatedHeight}px`;
            thumbHover.style.transform = "none";

            thumbHover.classList.remove("top-view");
            thumbHover.classList.add("bottom-view");
        }
    };

    const ensureThumbInView = () => {
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
        const wideBar = document.querySelector(".wide-audio-control");
        const bottomOffset = wideBar ? wideBar.getBoundingClientRect().height : 0;
        const rect = thumbHover.getBoundingClientRect();
        const isFullyVisible =
            rect.top >= 88 &&
            rect.bottom <= viewportHeight - bottomOffset;

        if (!isFullyVisible) {
            thumbHover.scrollIntoView({
                behavior: "smooth",
                block: "nearest",
                inline: "nearest"
            });
        }
    };

    applyThumbPosition();

    const imageUrl = `${thumbLink}/${encodeURIComponent(word)}_thumb.jpg`;

    if (lastImageUrl !== imageUrl) {
        thumbHover.style.display = "none";
        thumbHover.style.backgroundImage = "none";

        lastImageUrl = imageUrl;

        try {
            const blob = await fetchAndCacheMedia(imageUrl);
            const objectUrl = URL.createObjectURL(blob);
            const img = new Image();

            img.onload = () => {
                applyThumbPosition();
                thumbHover.style.backgroundImage = `url("${objectUrl}")`;
                thumbHover.style.display = "block";
                ensureThumbInView();
            };

            img.onerror = () => {
                URL.revokeObjectURL(objectUrl);
                hideThumbHover();
            };

            img.src = objectUrl;
        } catch {
            hideThumbHover();
        }
    } else {
        applyThumbPosition();
        thumbHover.style.display = "block";
        ensureThumbInView();
    }
}





function hideThumbHover() {
    const thumbHover = document.querySelector("#thumb-hover");
    if (!thumbHover) return;
    thumbHover.style.display = "none";
}

// =========================
// AUDIO & SEGMENT GUARD
// =========================

function resolveAutoPlayFinish(status = "done") {
    if (autoPlayFinishResolver) {
        const resolve = autoPlayFinishResolver;
        autoPlayFinishResolver = null;
        resolve(status);
    }
}

function clearSegmentGuards() {
    if (segmentStopTimer !== null) {
        clearTimeout(segmentStopTimer);
        segmentStopTimer = null;
    }
    if (segmentRafId !== null) {
        cancelAnimationFrame(segmentRafId);
        segmentRafId = null;
    }
}

function clearCurrentButton(status = "done") {
    clearSegmentGuards();
    if (currentButton) {
        currentButton.classList.remove("playing");
        currentButton = null;
    }
    currentSegment = null;
    resolveAutoPlayFinish(status);
}

function enforceSegmentEnd(requestId) {
    if (!currentSegment || currentSegment.requestId !== requestId) return true;
    if (currentSegment.endSec === null) return false;

    const duration = Number.isFinite(audioPlayer.duration) ? audioPlayer.duration : Infinity;
    const effectiveEndSec = Math.min(currentSegment.endSec, duration);

    if (audioPlayer.currentTime >= effectiveEndSec) {
        audioPlayer.pause();
        clearCurrentButton("done");
        return true;
    }
    return false;
}

function startSegmentGuards(requestId) {
    clearSegmentGuards();
    if (!currentSegment || currentSegment.requestId !== requestId || currentSegment.endSec === null) return;
    if (enforceSegmentEnd(requestId)) return;

    const duration = Number.isFinite(audioPlayer.duration) ? audioPlayer.duration : Infinity;
    const effectiveEndSec = Math.min(currentSegment.endSec, duration);
    const remainingMs = (effectiveEndSec - audioPlayer.currentTime) * 1000;

    segmentStopTimer = setTimeout(() => {
        if (!currentSegment || currentSegment.requestId !== requestId) return;
        audioPlayer.pause();
        clearCurrentButton("done");
    }, Math.max(0, remainingMs));

    const tick = () => {
        if (audioPlayer.paused || audioPlayer.ended) return;
        if (enforceSegmentEnd(requestId)) return;
        segmentRafId = requestAnimationFrame(tick);
    };
    segmentRafId = requestAnimationFrame(tick);
}

function getAudioTypeClass(button) {
    if (!button?.classList) return null;
    for (const c of button.classList) {
        if (AUDIO_TYPE_CLASSES.has(c)) return c;
    }
    return Array.from(button.classList).find(
        c => c !== "audio-btn" && c !== "playing" && c !== "is-empty"
    ) || null;
}

function recordAudioContext(button, isRealPlay = true) {
    if (!button) return;
    if (isRealPlay) {
        if (lastAudioButton) {
            lastAudioButton.classList.remove('last-play');
        }
        lastAudioButton = button;
        lastAudioButton.classList.add('last-play');
    }

    const parent = button.closest(".audio-controls");
    if (parent) lastAudioControlsParent = parent;
    const typeClass = getAudioTypeClass(button);
    if (typeClass) lastAudioTypeClass = typeClass;
}

function playUrlSegment(src, range, button) {
    const requestId = ++playbackRequestId;

    clearSegmentGuards();
    audioPlayer.pause();
    if (currentButton) currentButton.classList.remove("playing");
    resolveAutoPlayFinish("stopped");

    currentButton = button;
    currentSegment = range ? { ...range, requestId } : null;
    currentButton.classList.add("playing");
    recordAudioContext(button, true);

    const resolvedSrc = src.startsWith("http") || src.startsWith("./") || src.startsWith("/")
        ? src
        : `${NUMBER_AUDIO_LINK}/${src}`;

    return new Promise(resolve => {
        autoPlayFinishResolver = resolve;

        fetchAndCacheMedia(resolvedSrc)
            .then(blob => {
                if (requestId !== playbackRequestId) {
                    resolveAutoPlayFinish("stopped");
                    return;
                }

                if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
                currentObjectUrl = URL.createObjectURL(blob);

                const startSec = range ? range.startSec : 0;

                const beginPlay = () => {
                    if (requestId !== playbackRequestId) {
                        resolveAutoPlayFinish("stopped");
                        return;
                    }
                    audioPlayer.play().then(() => {
                        if (requestId === playbackRequestId) startSegmentGuards(requestId);
                    }).catch(error => {
                        if (requestId !== playbackRequestId) {
                            resolveAutoPlayFinish("stopped");
                            return;
                        }
                        console.error("Failed to play audio:", resolvedSrc, error);
                        clearCurrentButton("error");
                    });
                };

                const seekAndPlay = () => {
                    if (requestId !== playbackRequestId) {
                        resolveAutoPlayFinish("stopped");
                        return;
                    }
                    if (Math.abs(audioPlayer.currentTime - startSec) < 0.03) {
                        beginPlay();
                        return;
                    }
                    audioPlayer.addEventListener("seeked", beginPlay, { once: true });
                    audioPlayer.currentTime = startSec;
                };

                audioPlayer.addEventListener("loadedmetadata", seekAndPlay, { once: true });
                audioPlayer.src = currentObjectUrl;
                audioPlayer.load();
            })
            .catch(error => {
                if (requestId !== playbackRequestId) {
                    resolveAutoPlayFinish("stopped");
                    return;
                }
                console.error("Failed to fetch audio:", resolvedSrc, error);
                clearCurrentButton("error");
            });
    });
}

function playAudioButtonDirect(audioBtn) {
    if (!audioBtn || audioBtn.disabled || audioBtn.classList.contains("is-empty")) {
        return Promise.resolve("missing");
    }

    const kind = audioBtn.dataset.audioKind;
    if (kind === "word") {
        const word = audioBtn.dataset.word;
        const packName = audioBtn.dataset.packName || undefined;
        const typeIndex = Number(audioBtn.dataset.typeIndex);
        const type = wordAudioTypes[typeIndex];
        if (!type) return Promise.resolve("missing");
        const timestamps = normalizeTimestamps(getWordTimestamps(word, packName), 4);
        const range = getSegmentRange(timestamps, type.index);
        const src = getAudioUrl(word, packName);
        if (!range || !src) return Promise.resolve("missing");
        if (type.index === 3) showThumbHover(word, packName, audioBtn);
        else hideThumbHover();
        return playUrlSegment(src, range, audioBtn);
    }

    if (kind === "alphabet") {
        const letter = audioBtn.dataset.letter;
        const typeIndex = Number(audioBtn.dataset.typeIndex);
        const type = alphabetAudioTypes[typeIndex];
        const timestamps = alphabetData[letter];
        if (!type || !timestamps) return Promise.resolve("missing");
        const norm = normalizeTimestamps(timestamps, 3);
        const range = getSegmentRange(norm, type.index);
        if (!range) return Promise.resolve("missing");
        const src = `${ALPHABET_AUDIO_LINK}/${encodeURIComponent(letter)}${AUDIO_FILE_TYPE}`;
        hideThumbHover();
        return playUrlSegment(src, range, audioBtn);
    }

    if (kind === "number") {
        const src = audioBtn.dataset.audioSrc;
        if (!src) return Promise.resolve("missing");
        hideThumbHover();
        return playUrlSegment(src, null, audioBtn);
    }

    return Promise.resolve("missing");
}

function playAudio(word, type, button, packName) {
    const timestamps = normalizeTimestamps(getWordTimestamps(word, packName), 4);
    const range = getSegmentRange(timestamps, type.index);
    if (!range) return;

    const src = getAudioUrl(word, packName);
    if (!src) return;

    playUrlSegment(src, range, button);
}

function playAlphabetAudio(letter, type, timestamps, button) {
    const norm = normalizeTimestamps(timestamps, 3);
    const range = getSegmentRange(norm, type.index);
    if (!range) return;

    const src = `${ALPHABET_AUDIO_LINK}/${encodeURIComponent(letter)}${AUDIO_FILE_TYPE}`;
    playUrlSegment(src, range, button);
}

audioPlayer.addEventListener("timeupdate", () => {
    enforceSegmentEnd(playbackRequestId);
});

audioPlayer.addEventListener("durationchange", () => {
    if (!audioPlayer.paused && currentSegment?.requestId === playbackRequestId) {
        startSegmentGuards(playbackRequestId);
    }
});

audioPlayer.addEventListener("playing", () => {
    if (currentSegment?.requestId === playbackRequestId) {
        startSegmentGuards(playbackRequestId);
    }
});

audioPlayer.addEventListener("ended", () => {
    clearCurrentButton("done");
    document.querySelector("#thumb-hover")?.classList.remove("playing");
});

audioPlayer.addEventListener("pause", () => {
    clearSegmentGuards();

    if (currentButton) currentButton.classList.remove("playing");

    document.querySelector("#thumb-hover")?.classList.remove("playing");
});

audioPlayer.addEventListener("play", () => {
    if (currentButton) currentButton.classList.add("playing");

    document.querySelector("#thumb-hover")?.classList.add("playing");
});

// =========================
// WIDE AUDIO CONTROL, LOOP & AUTO PLAY
// =========================

function sleepMs(ms) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
}

function initDefaultAudioContext() {
    if (defaultAnchorButton && lastAudioControlsParent && lastAudioTypeClass) return;
    const firstBtn = document.querySelector(".audio-btn:not(.is-empty):not(:disabled)");
    if (firstBtn) {
        defaultAnchorButton = firstBtn;
        recordAudioContext(firstBtn, false);
    }
}

function getActiveButtons(selectorOrRoot, byClass = false) {
    if (byClass) {
        if (!lastAudioTypeClass) return [];
        return Array.from(document.querySelectorAll(`.audio-btn.${CSS.escape(lastAudioTypeClass)}:not(.is-empty):not(:disabled)`));
    }
    if (!selectorOrRoot) return [];
    return Array.from(selectorOrRoot.querySelectorAll(".audio-btn:not(.is-empty):not(:disabled)"));
}

function stepButtonList(buttons, step) {
    if (autoPlayMode !== null) {
        stopAutoPlay();
    }
    if (!buttons.length) return;
    const anchor = currentButton || lastAudioButton;
    if (!anchor) {
        const nextBtn = step >= 0 ? buttons[0] : buttons[buttons.length - 1];
        recordAudioContext(nextBtn, true);
        nextBtn.click();
        return;
    }

    const curIdx = buttons.indexOf(anchor);
    const nextIdx = curIdx === -1
        ? (step >= 0 ? 0 : buttons.length - 1)
        : (curIdx + step + buttons.length) % buttons.length;
    const nextBtn = buttons[nextIdx];
    recordAudioContext(nextBtn, true);
    nextBtn.click();
}

function cycleControlsButtons(controlsEl) {
    if (!controlsEl) return;
    const buttons = Array.from(controlsEl.querySelectorAll(".audio-btn:not(.is-empty):not(:disabled)"));
    if (!buttons.length) return;

    if (lastClickedControlsEl !== controlsEl) {
        lastClickedControlsEl = controlsEl;
        parentCycleIndex.set(controlsEl, 0);
        buttons[0].click();
        return;
    }

    const prevIdx = parentCycleIndex.get(controlsEl) ?? -1;
    const nextIdx = (prevIdx + 1) % buttons.length;
    parentCycleIndex.set(controlsEl, nextIdx);
    buttons[nextIdx].click();
}

function prepareLabelCycle(labelEl) {
    labelEl.style.cursor = "pointer";
    labelEl.style.pointerEvents = "auto";
}

function revealAudioButton(audioBtn) {
    if (!audioBtn) return;

    let parentDetails = audioBtn.closest("details");
    while (parentDetails) {
        if (!parentDetails.open) parentDetails.open = true;
        parentDetails = parentDetails.parentElement?.closest("details");
    }

    const wideBar = document.querySelector(".wide-audio-control");
    const bottomOffset = wideBar ? wideBar.getBoundingClientRect().height : 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;

    const rect = audioBtn.getBoundingClientRect();
    const inViewport =
        rect.top >= 88 &&
        rect.bottom <= viewportHeight - bottomOffset;

    if (!inViewport) {
        if (document.activeElement !== audioBtn) {
            audioBtn.focus({ preventScroll: true });
        }
        audioBtn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
}

function shuffleDetailsList(shuffleBtn) {
    const details = shuffleBtn.closest("details");
    if (!details) return;
    const list = details.querySelector(".shuffle-list");
    if (!list) return;

    const children = Array.from(list.children);
    for (let i = children.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [children[i], children[j]] = [children[j], children[i]];
    }
    children.forEach(child => list.appendChild(child));
}

function setAutoPlayButtonStates(activeBtn) {
    document.querySelectorAll("button.auto-play-full, button.auto-play-last-type").forEach(btn => {
        btn.classList.remove("active");
        btn.classList.remove("auto-play");
    });
    if (activeBtn) {
        activeBtn.classList.add("active");
        activeBtn.classList.add("auto-play");
    }
}

function stopAutoPlay() {
    autoPlayRunId++;
    autoPlayMode = null;
    autoPlayActiveBtn = null;

    setAutoPlayButtonStates(null);
    playbackRequestId++;
    clearSegmentGuards();
    audioPlayer.pause();
    clearCurrentButton("stopped");
}

function getShuffleControlsList(details) {
    const shuffleList = details?.querySelector(".shuffle-list");
    if (!shuffleList) return [];
    return Array.from(shuffleList.querySelectorAll(".audio-controls")).filter(
        el => el.querySelector(".audio-btn:not(.is-empty):not(:disabled)")
    );
}

async function runAutoPlayShuffleDetailsList(button, mode) {
    const details = button?.closest("details");
    if (!details) return;

    if (autoPlayMode === mode && autoPlayActiveBtn === button) {
        stopAutoPlay();
        return;
    }

    const lockedTypeClass = lastAudioTypeClass || getAudioTypeClass(lastAudioButton);
    const anchorControlsParent = lastAudioControlsParent;

    stopAutoPlay();

    const controlsList = getShuffleControlsList(details);
    if (!controlsList.length) return;

    const runId = ++autoPlayRunId;
    autoPlayMode = mode;
    autoPlayActiveBtn = button;
    setAutoPlayButtonStates(button);

    let startIndex = 0;
    if (anchorControlsParent) {
        const foundIndex = controlsList.indexOf(anchorControlsParent);
        if (foundIndex !== -1) startIndex = foundIndex;
    }

    for (let i = startIndex; i < controlsList.length; i++) {
        if (runId !== autoPlayRunId || autoPlayMode !== mode) break;

        if (i > startIndex) {
            await sleepMs(default_word_gap);
            if (runId !== autoPlayRunId || autoPlayMode !== mode) break;
        }

        const controlsEl = controlsList[i];
        lastAudioControlsParent = controlsEl;

        const allBtns = Array.from(controlsEl.querySelectorAll(".audio-btn:not(.is-empty):not(:disabled)"));
        if (!allBtns.length) continue;

        let targetBtns = allBtns;
        if (mode === "last-type") {
            const matched = lockedTypeClass
                ? allBtns.filter(btn => btn.classList.contains(lockedTypeClass))
                : [];
            targetBtns = matched.length ? matched : [allBtns[0]];
        }

        for (let j = 0; j < targetBtns.length; j++) {
            if (runId !== autoPlayRunId || autoPlayMode !== mode) break;

            if (j > 0) {
                await sleepMs(default_audio_gap);
                if (runId !== autoPlayRunId || autoPlayMode !== mode) break;
            }

            const btn = targetBtns[j];
            recordAudioContext(btn, true);
            revealAudioButton(btn);
            const result = await playAudioButtonDirect(btn);
            if (result === "stopped" || result === "error" || runId !== autoPlayRunId || autoPlayMode !== mode) {
                stopAutoPlay();
                return;
            }
        }
    }

    if (runId === autoPlayRunId) {
        stopAutoPlay();
    }
}

function autoPlayFullShuffleDetailsList(button) {
    return runAutoPlayShuffleDetailsList(button, "full");
}

function autoPlayLastTypeShuffleDetailsList(button) {
    return runAutoPlayShuffleDetailsList(button, "last-type");
}

// =========================
// WORD ITEMS
// =========================

function createAudioButton(word, type, timestampMs, packName) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `audio-btn ${type.className}`;
    button.setAttribute("aria-label", type.label);
    button.title = type.label;
    button.dataset.audioKind = "word";
    button.dataset.word = word;
    button.dataset.typeIndex = String(type.index);
    if (packName) button.dataset.packName = packName;

    if (timestampMs === null) {
        button.classList.add("is-empty");
        button.disabled = true;
        button.setAttribute("aria-hidden", "true");
        button.tabIndex = -1;
        return button;
    }

    return button;
}

function createWordItem(word, timestamps, packName) {
    const item = document.createElement("div");
    item.className = "full-word";

    const name = document.createElement("div");
    name.className = "word-name";
    name.textContent = word;
    prepareLabelCycle(name);

    const controls = document.createElement("div");
    controls.className = "audio-controls";

    const normalized = normalizeTimestamps(timestamps, 4);
    wordAudioTypes.forEach(type => {
        controls.appendChild(createAudioButton(word, type, normalized[type.index], packName));
    });

    item.appendChild(name);
    item.appendChild(controls);
    return item;
}

function createWordList(entries, packName) {
    const list = document.createElement("div");
    list.className = "word-list shuffle-list";
    entries.forEach(([word, timestamps]) => list.appendChild(createWordItem(word, timestamps, packName)));
    return list;
}

// =========================
// 1-100 NUMBERS
// =========================

function getOrderedNumbers0To99() {
    const ordered = ["1", "11", "10", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
    for (let d = 2; d <= 9; d++) {
        ordered.push(String(d));
        ordered.push(`1${d}`);
        for (let u = 0; u <= 9; u++) ordered.push(`${d}${u}`);
    }
    return ordered;
}

function renderNumbers1To100() {
    const container = document.createElement("div");
    container.className = "main-content";

    const grid = document.createElement("div");
    grid.className = "number-grid shuffle-list";

    const nums = getOrderedNumbers0To99();
    const totalRows = 12;
    const totalCols = 10;
    const cells = Array.from({ length: totalCols }, () => Array(totalRows).fill(null));

    let idx = 0;
    for (let c = 0; c < totalCols && idx < nums.length; c++) {
        for (let r = 0; r < totalRows && idx < nums.length; r++) {
            cells[c][r] = nums[idx++];
        }
    }

    for (let c = 0; c < totalCols; c++) {
        for (let r = 0; r < totalRows; r++) {
            const numText = cells[c][r];
            if (numText === null && c > 0) continue;

            const card = document.createElement("div");
            card.className = "full-number";

            if (!numText) {
                grid.appendChild(card);
                continue;
            }

            const textEl = document.createElement("div");
            textEl.className = "number-text";
            textEl.textContent = numText;
            prepareLabelCycle(textEl);

            const controls = document.createElement("div");
            controls.className = "audio-controls";

            const btnNum = document.createElement("button");
            btnNum.type = "button";
            btnNum.className = "audio-btn audio-num";
            btnNum.title = numText;
            btnNum.dataset.audioKind = "number";
            btnNum.dataset.audioSrc = `${NUMBER_AUDIO_LINK}/${numText}${AUDIO_FILE_TYPE}`;

            const btnNumEnd = document.createElement("button");
            btnNumEnd.type = "button";
            btnNumEnd.className = "audio-btn audio-num-end";
            btnNumEnd.title = `${numText}End`;
            btnNumEnd.dataset.audioKind = "number";
            btnNumEnd.dataset.audioSrc = `${NUMBER_AUDIO_LINK}/${numText}End${AUDIO_FILE_TYPE}`;

            controls.appendChild(btnNum);
            controls.appendChild(btnNumEnd);
            card.appendChild(textEl);
            card.appendChild(controls);
            grid.appendChild(card);
        }
    }

    container.appendChild(grid);
    return container;
}

// =========================
// ALPHABET
// =========================

function renderAlphabet() {
    const container = document.createElement("div");
    container.className = "main-content";

    const list = document.createElement("div");
    list.className = "alphabet-list shuffle-list";

    Object.entries(alphabetData).forEach(([letter, timestamps]) => {
        const card = document.createElement("div");
        card.className = "full-letter";

        const textEl = document.createElement("div");
        textEl.className = "text-letter";
        textEl.textContent = letter;
        prepareLabelCycle(textEl);

        const controls = document.createElement("div");
        controls.className = "audio-controls";

        const norm = normalizeTimestamps(timestamps, 3);
        alphabetAudioTypes.forEach(type => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `audio-btn ${type.className}`;
            btn.title = type.label;
            btn.setAttribute("aria-label", type.label);
            btn.dataset.audioKind = "alphabet";
            btn.dataset.letter = letter;
            btn.dataset.typeIndex = String(type.index);

            if (norm[type.index] === null) {
                btn.classList.add("is-empty");
                btn.disabled = true;
                btn.setAttribute("aria-hidden", "true");
                btn.tabIndex = -1;
            }
            controls.appendChild(btn);
        });

        card.appendChild(textEl);
        card.appendChild(controls);
        list.appendChild(card);
    });

    container.appendChild(list);
    return container;
}

// =========================
// COLLAPSE & RENDER
// =========================

function getUniqueWordMap() {
    const wordMap = new Map();
    Object.entries(wordPackData).forEach(([packName, wordsObj]) => {
        if (!wordsObj || typeof wordsObj !== "object" || Array.isArray(wordsObj)) return;
        Object.entries(wordsObj).forEach(([word, timestamps]) => {
            if (!wordMap.has(word)) wordMap.set(word, { timestamps, packName });
        });
    });
    return wordMap;
}

function createCollapse(title, contentOrFactory, className, hideShuffle = true) {
    const details = document.createElement("details");
    details.className = className;

    const summary = document.createElement("summary");
    summary.textContent = title;

    let funcWrap;

    if (!hideShuffle) {
        funcWrap = document.createElement("div");
        funcWrap.className = "summary-func-btn";

        const autoPlayLastTypeBtn = document.createElement("button");
        autoPlayLastTypeBtn.type = "button";
        autoPlayLastTypeBtn.className = "auto-play-last-type";
        autoPlayLastTypeBtn.title = "Auto Play Last Type";
        autoPlayLastTypeBtn.setAttribute("aria-label", "Auto Play Last Type");
        funcWrap.appendChild(autoPlayLastTypeBtn);

        const autoPlayFullBtn = document.createElement("button");
        autoPlayFullBtn.type = "button";
        autoPlayFullBtn.className = "auto-play-full";
        autoPlayFullBtn.title = "Auto Play Full";
        autoPlayFullBtn.setAttribute("aria-label", "Auto Play Full");
        funcWrap.appendChild(autoPlayFullBtn);

        const shuffleBtn = document.createElement("button");
        shuffleBtn.type = "button";
        shuffleBtn.className = "shuffle-btn";
        shuffleBtn.title = "Shuffle";
        shuffleBtn.setAttribute("aria-label", "Shuffle");
        funcWrap.appendChild(shuffleBtn);

        summary.appendChild(funcWrap);
    }

    details.appendChild(summary);

    if (typeof contentOrFactory === "function") {
        const onToggle = () => {
            if (!details.open) return;
            details.removeEventListener("toggle", onToggle);
            funcWrap?.classList.add("active");
            const node = contentOrFactory();
            if (node) details.appendChild(node);
        };
        details.addEventListener("toggle", onToggle);
    }
    else if (contentOrFactory) {
        details.appendChild(contentOrFactory);
    }

    return details;
}



function renderByPack() {
    const container = document.createElement("div");
    container.className = "main-content";

    Object.entries(wordPackData)
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
        .forEach(([packName, wordsObj]) => {
            if (!wordsObj || typeof wordsObj !== "object" || Array.isArray(wordsObj)) return;
            const entries = Object.entries(wordsObj);
            container.appendChild(createCollapse(`${packName} (${entries.length})`, () => createWordList(entries, packName), "sub-collapse", false));
        });

    return container;
}

function renderAZ() {
    const container = document.createElement("div");
    container.className = "main-content";

    const wordMap = getUniqueWordMap();
    const groups = {};

    wordMap.forEach(({ timestamps, packName }, word) => {
        const letter = word.charAt(0).toUpperCase() || "#";
        if (!groups[letter]) groups[letter] = [];
        groups[letter].push([word, timestamps, packName]);
    });

    Object.keys(groups)
        .sort((a, b) => a.localeCompare(b))
        .forEach(letter => {
            const entries = groups[letter].sort(([a], [b]) => a.localeCompare(b));
            const list = document.createElement("div");
            list.className = "word-list shuffle-list";
            entries.forEach(([word, timestamps, packName]) => {
                list.appendChild(createWordItem(word, timestamps, packName));
            });
            container.appendChild(createCollapse(`${letter} (${entries.length})`, list, "sub-collapse", false));
        });

    return container;
}

function renderAll() {
    const container = document.createElement("div");
    container.className = "main-content";

    const wordMap = getUniqueWordMap();
    const entries = Array.from(wordMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([word, { timestamps, packName }]) => [word, timestamps, packName]);

    const list = document.createElement("div");
    list.className = "word-list shuffle-list";
    entries.forEach(([word, timestamps, packName]) => {
        list.appendChild(createWordItem(word, timestamps, packName));
    });

    container.appendChild(list);
    return container;
}

function renderPage() {
    const root = document.querySelector(".container");
    if (!root) return;

    const thumbHover = root.querySelector("#thumb-hover");
    const app = root.querySelector("#app");
    app.innerHTML = "";

    app.appendChild(createCollapse("Alphabet", () => renderAlphabet(), "main-collapse alphabet-collapse", false));
    app.appendChild(createCollapse("1-100", () => renderNumbers1To100(), "main-collapse number-collapse", false));

    app.appendChild(createCollapse("All Words", () => renderAll(), "main-collapse", false));
    app.appendChild(createCollapse("By Packs", () => renderByPack(), "main-collapse"));
    app.appendChild(createCollapse("By A-Z", () => renderAZ(), "main-collapse"));

    if (thumbHover && thumbHover.parentElement !== app) {
        app.prepend(thumbHover);
    }

    initDefaultAudioContext();
}


// =========================
// SETTINGS INPUT SYNC
// =========================

document.addEventListener("input", event => {
    const input = event.target.closest("#default-audio-gap, #default-word-gap");
    if (!input) return;

    if (input.id === "default-audio-gap") {
        const value = normalizeGapValue(input.value, DEFAULT_AUDIO_GAP_VALUE);
        default_audio_gap = value;
        setCachedValue(SETTINGS_AUDIO_GAP_KEY, value);
    } else if (input.id === "default-word-gap") {
        const value = normalizeGapValue(input.value, DEFAULT_WORD_GAP_VALUE);
        default_word_gap = value;
        setCachedValue(SETTINGS_WORD_GAP_KEY, value);
    }
});

// =========================
// SINGLE CLICK DELEGATION
// =========================

document.addEventListener("click", event => {
    const target = event.target;

    if (target.closest(".summary-func-btn") && !target.closest("button.auto-play-last-type, button.auto-play-full, button.shuffle-btn")) {
        event.preventDefault();
        event.stopPropagation();
        return;
    }

    const autoPlayLastTypeBtn = target.closest("button.auto-play-last-type");
    if (autoPlayLastTypeBtn) {
        event.preventDefault();
        event.stopPropagation();
        autoPlayLastTypeShuffleDetailsList(autoPlayLastTypeBtn);
        return;
    }

    const autoPlayFullBtn = target.closest("button.auto-play-full");
    if (autoPlayFullBtn) {
        event.preventDefault();
        event.stopPropagation();
        autoPlayFullShuffleDetailsList(autoPlayFullBtn);
        return;
    }

    const shuffleBtn = target.closest("button.shuffle-btn");
    if (shuffleBtn) {
        event.preventDefault();
        event.stopPropagation();
        shuffleDetailsList(shuffleBtn);
        return;
    }

    const wideNext = target.closest(".wide-audio-control .audio-btn-next");
    if (wideNext) {
        initDefaultAudioContext();
        stepButtonList(getActiveButtons(lastAudioControlsParent, false), 1);
        return;
    }

    const widePrev = target.closest(".wide-audio-control .audio-btn-prev");
    if (widePrev) {
        initDefaultAudioContext();
        stepButtonList(getActiveButtons(lastAudioControlsParent, false), -1);
        return;
    }

    const wideDown = target.closest(".wide-audio-control .audio-btn-down");
    if (wideDown) {
        initDefaultAudioContext();
        stepButtonList(getActiveButtons(null, true), 1);
        return;
    }

    const wideUp = target.closest(".wide-audio-control .audio-btn-up");
    if (wideUp) {
        initDefaultAudioContext();
        stepButtonList(getActiveButtons(null, true), -1);
        return;
    }

    const audioBtn = target.closest(".audio-btn");
    if (audioBtn) {
        if (audioBtn.disabled || audioBtn.classList.contains("is-empty")) return;
        recordAudioContext(audioBtn, true);
        const kind = audioBtn.dataset.audioKind;

        if (kind === "word") {
            const word = audioBtn.dataset.word;
            const packName = audioBtn.dataset.packName || undefined;
            const typeIndex = Number(audioBtn.dataset.typeIndex);
            const type = wordAudioTypes[typeIndex];
            if (type) {
                if (type.index === 3) showThumbHover(word, packName, audioBtn);
                else hideThumbHover();
                playAudio(word, type, audioBtn, packName);
            }
        } else if (kind === "alphabet") {
            const letter = audioBtn.dataset.letter;
            const typeIndex = Number(audioBtn.dataset.typeIndex);
            const type = alphabetAudioTypes[typeIndex];
            const timestamps = alphabetData[letter];
            if (type && timestamps) {
                hideThumbHover();
                playAlphabetAudio(letter, type, timestamps, audioBtn);
            }
        } else if (kind === "number") {
            const src = audioBtn.dataset.audioSrc;
            if (src) {
                hideThumbHover();
                playUrlSegment(src, null, audioBtn);
            }
        }

        revealAudioButton(audioBtn);
        return;
    }

    const controlsEl = target.closest(".audio-controls");
    if (controlsEl) {
        cycleControlsButtons(controlsEl);
        return;
    }

    if (!target.closest(".audio-03")) {
        hideThumbHover();
    }
});

// =========================
// KEYBOARD NAVIGATION
// =========================

document.addEventListener("keydown", event => {
    const keyMap = {
        ArrowLeft: ".wide-audio-control .audio-btn-prev",
        ArrowRight: ".wide-audio-control .audio-btn-next",
        ArrowUp: ".wide-audio-control .audio-btn-up",
        ArrowDown: ".wide-audio-control .audio-btn-down"
    };

    const selector = keyMap[event.key];
    if (!selector) return;

    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) {
        return;
    }

    event.preventDefault();
    initDefaultAudioContext();
    document.querySelector(selector)?.click();
});

loadSettingsFromDB();
loadEndlessData();
