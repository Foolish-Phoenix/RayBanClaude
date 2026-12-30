/**
 * Central constants of the channel server (limits, times, HTTP status codes).
 */

export const VERSION = '2.1.0'
export const SERVER_NAME = 'raybanclaude'

// ── Units ──────────────────────────────────────────────────────────────
export const BYTES_PER_KB = 1024
export const BYTES_PER_MB = 1_048_576
export const MS_PER_SECOND = 1000
export const MS_PER_MINUTE = 60_000
export const MS_PER_HOUR = 3_600_000

// ── Network ───────────────────────────────────────────────────────────────
export const DEFAULT_PORT = 18790
export const MIN_PORT = 1024
export const MAX_PORT = 65535
export const HTTP_DEFAULT_PORT = 80
export const LISTEN_HOST = '0.0.0.0' // LAN access from the phone

// ── Limits ─────────────────────────────────────────────────────────────
export const MAX_TEXT_CHARS = 8000            // user message
export const MAX_REPLY_CHARS = 10_000         // reply from Claude
export const MAX_MODE_PROMPT_CHARS = 4000
export const MAX_MODE_NAME_CHARS = 60
export const MAX_REASON_CHARS = 120
export const MAX_TEST_MESSAGE_CHARS = 500
export const MAX_IMESSAGE_CHARS = 2000
export const MAX_TTS_CHARS = 2500
export const MAX_LOG_PREVIEW_CHARS = 80
export const MAX_ACTIVITY_TEXT_CHARS = 160
export const MAX_ACTIVITY_ENTRIES = 100
export const MAX_ATTACHMENTS = 5

export const MAX_IMAGE_MB = 12
export const MAX_IMAGE_BYTES = MAX_IMAGE_MB * BYTES_PER_MB
export const MAX_ATTACHMENT_MB = 25
export const MAX_ATTACHMENT_BYTES = MAX_ATTACHMENT_MB * BYTES_PER_MB
export const MAX_REQUEST_MB = 16
export const MAX_REQUEST_BYTES = MAX_REQUEST_MB * BYTES_PER_MB

/** Base64 inflates by 4/3 – upper bound for the length of a Base64 image. */
const BASE64_GROUP_BYTES = 3
const BASE64_GROUP_CHARS = 4
export const MAX_IMAGE_BASE64_CHARS = Math.ceil(MAX_IMAGE_BYTES / BASE64_GROUP_BYTES) * BASE64_GROUP_CHARS + BASE64_GROUP_CHARS

// ── Times ─────────────────────────────────────────────────────────────────
export const FILE_TTL_HOURS = 24
export const FILE_TTL_MS = FILE_TTL_HOURS * MS_PER_HOUR
export const AUTH_MAX_FAILS = 10
export const AUTH_WINDOW_MINUTES = 15
export const AUTH_WINDOW_MS = AUTH_WINDOW_MINUTES * MS_PER_MINUTE
export const AUTH_LOCK_MS = AUTH_WINDOW_MS
export const CAPTURE_TTL_MINUTES = 5
export const CAPTURE_TTL_MS = CAPTURE_TTL_MINUTES * MS_PER_MINUTE
export const TTS_TIMEOUT_MS = 20_000
/** The first spoken part of a reply ends after the sentence that reaches this length – long enough to sound natural, short enough to start fast */
export const MIN_FIRST_SPEECH_CHARS = 40
// A first part longer than this starts at a comma instead (the voice begins sooner)
export const MAX_FIRST_SPEECH_CHARS = 100
// …but only after this many words, so the first clip is not a lone "Yes,"
export const MIN_CLAUSE_WORDS = 5
export const WS_IDLE_TIMEOUT_SECONDS = 120
export const PHONE_ACTION_TIMEOUT_MS = 25_000
export const MAX_ACTION_RESULT_CHARS = 300

// ── Memory ─────────────────────────────────────────────────────────────
export const MAX_MEMORY_ITEMS = 200
export const MAX_MEMORY_ITEM_CHARS = 300
/** How often the channel checks for facts the Claude app queued for the glasses */
export const PENDING_MEMORY_POLL_MS = 5000

// ── Conversation history ───────────────────────────────────────────────────────
export const MS_PER_DAY = 86_400_000
export const HISTORY_DAYS = 30                 // how long the history stays on the PC
export const MAX_HISTORY_ENTRY_CHARS = 2000
export const MAX_HISTORY_READ_CHARS = 30_000   // the most brille_verlauf returns
export const DEFAULT_HISTORY_READ_DAYS = 3
export const JSON_INDENT = 2

// ── Token ──────────────────────────────────────────────────────────────────
export const TOKEN_BYTES = 24              // → 48 hex characters
export const TOKEN_PREVIEW_CHARS = 4
export const TOKEN_PREVIEW_TAIL = -2
export const RANDOM_SUFFIX_BYTES = 4
export const PRIVATE_FILE_MODE = 0o600
export const PRIVATE_DIR_MODE = 0o700

// ── ElevenLabs (optional) ──────────────────────────────────────────────────
export const ELEVENLABS_MODEL = 'eleven_flash_v2_5' // multilingual (incl. German), lowest latency
export const ELEVENLABS_DEFAULT_VOICE = 'XB0fDUnXU5powFXDhCwa' // Charlotte
export const ELEVENLABS_STABILITY = 0.5
export const ELEVENLABS_SIMILARITY = 0.75

// ── OpenAI-compatible TTS (optional, e.g. a self-hosted Kokoro server) ──────────
export const OPENAI_TTS_EXAMPLE_URL = 'http://localhost:8880/v1/audio/speech'
export const OPENAI_TTS_DEFAULT_VOICE = 'af_heart' // Kokoro's default English voice
export const OPENAI_TTS_DEFAULT_MODEL = 'kokoro'
// Said in every head's voice at start-up (warms up the local voice server) – the app plays one while a photo is sent
export const FILLER_PHRASES = ['One sec.', 'Looking.', 'Let me see.'] as const
export const OPENAI_TTS_FORMAT = 'mp3' // the app plays MP3 directly

// ── Balaur's heads: default Kokoro voice and speed per head ─────────────────────
export const HEAD_ATLAS_DEFAULT_VOICE = 'am_michael' // warm American male (bm_george sounded grating)
export const HEAD_ATLAS_DEFAULT_SPEED = 0.95
export const HEAD_SAGE_DEFAULT_VOICE = 'af_heart'   // warm, even
export const HEAD_SAGE_DEFAULT_SPEED = 0.95
export const HEAD_BELLA_DEFAULT_VOICE = 'af_bella'  // bright, expressive
export const HEAD_BELLA_DEFAULT_SPEED = 1.05
export const HEAD_MIN_SPEED = 0.5
export const HEAD_MAX_SPEED = 2
/** How many message → head entries the server keeps (requested heads, heads of sent replies) */
export const MAX_TRACKED_HEADS = 200

// ── Image formats (magic bytes) ──────────────────────────────────────────────
export const JPEG_MAGIC_HEX = 'ffd8ff'
export const PNG_MAGIC_HEX = '89504e47'
export const HEIC_BRAND_START = 4
export const HEIC_BRAND_END = 12
export const MIN_IMAGE_HEADER_BYTES = HEIC_BRAND_END

// ── HTTP status ────────────────────────────────────────────────────────────
export const HTTP_OK = 200
export const HTTP_ACCEPTED = 202
export const HTTP_NO_CONTENT = 204
export const HTTP_BAD_REQUEST = 400
export const HTTP_BAD_GATEWAY = 502
export const HTTP_UNAUTHORIZED = 401
export const HTTP_FORBIDDEN = 403
export const HTTP_NOT_FOUND = 404
export const HTTP_PAYLOAD_TOO_LARGE = 413
export const HTTP_UNSUPPORTED_MEDIA = 415
export const HTTP_TOO_MANY_REQUESTS = 429
export const HTTP_INTERNAL_ERROR = 500
export const HTTP_NOT_IMPLEMENTED = 501

/** WebSocket readyState "open" (see WHATWG specification). */
export const WS_OPEN = 1

// ── Voice notes on the server ───────────────────────────────────────────────
export const MAX_NOTE_NAME_CHARS = 60
export const MAX_NOTE_FOLDER_DEPTH = 3
export const MAX_NOTE_TEXT_CHARS = 20_000
/** Read back at most this much of a note (it is spoken aloud) */
export const MAX_NOTE_READ_CHARS = 4_000
export const NOTE_SUMMARY_CHARS = 90
export const MAX_NOTES_LISTED = 50
/** "Gift ideas 2", "Gift ideas 3" … when a name is taken */
export const FIRST_DUPLICATE_NUMBER = 2
export const MAX_DUPLICATE_NUMBER = 99

// ── Home Assistant ──────────────────────────────────────────────────────────
export const HA_TIMEOUT_MS = 8_000
export const MAX_HA_ENTITIES_LISTED = 40
export const MAX_HA_LIST_ITEMS = 100
export const HA_MIN_BRIGHTNESS = 0
export const HA_MAX_BRIGHTNESS = 100
export const HA_MIN_TEMPERATURE = 5
export const HA_MAX_TEMPERATURE = 35

// ── Extras of a reply (one-tap buttons, guide card, caption) ─────────────────
export const MAX_REPLY_ACTIONS = 3
export const MAX_ACTION_LABEL_CHARS = 40
export const MAX_ACTION_VALUE_CHARS = 300
export const MAX_CAPTION_CHARS = 120
export const MAX_GUIDE_TITLE_CHARS = 60
export const MAX_GUIDE_TEXT_CHARS = 400
export const MAX_GUIDE_STEPS = 100
/** Editable head names and personalities (dashboard) */
export const MAX_HEAD_NAME_CHARS = 20
export const MAX_HEAD_PERSONALITY_CHARS = 400
/** How much of the caption goes into a saved photo's file name */
export const MAX_PHOTO_NAME_CAPTION_CHARS = 50

// ── Fresh conversation after a quiet hour (lib/idle.ts, update.sh) ──────────────
export const IDLE_CLEAR_MS = MS_PER_HOUR
// A "recording" flag the app never switched off counts as stale after this long
const RECORDING_FLAG_MAX_HOURS = 4
export const RECORDING_FLAG_MAX_MS = RECORDING_FLAG_MAX_HOURS * MS_PER_HOUR
export const IDLE_FILE_NAME = 'idle-state'

// ── Quick session (Claude Code on Haiku answers Sage/Bella small talk; worker.ts, lib/worker-route.ts) ──
/** Longer questions are rarely small talk – the main session takes them */
export const MAX_QUICK_TEXT_CHARS = 400
/** A worker poll waits this long for a message before it asks again */
export const WORKER_POLL_MS = 25_000
/** The worker counts as running if it asked within this time */
export const WORKER_ALIVE_MS = 40_000
/** Pause after a failed poll (primary restarting) */
export const WORKER_RETRY_MS = 3_000
/** A message the quick session got but made no tool call for within this time goes to the main session
 *  (it sometimes answers in its transcript, which never reaches the phone); RAYBANCLAUDE_QUICK_ANSWER_MS overrides */
export const QUICK_ANSWER_MS = 8_000  // Haiku calls reply within ~3 s when it answers at all
/** Lines of recent conversation passed along when the answering session changes */
export const MAX_RECENT_LINES = 6
export const MAX_RECENT_LINE_CHARS = 200
/** Routed messages kept for a hand-over to the main session */
export const MAX_ROUTED_MESSAGES = 50
export const WORKER_SECRET_BYTES = 32
export const WORKER_SECRET_FILE_NAME = 'worker-secret'
export const WORKER_SECRET_HEADER = 'x-worker-secret'
/** Expert mode in which the quick session may answer */
export const QUICK_MODE = 'General'

// ── Code mode (lib/code-projects.ts) ──
export const MAX_PROJECT_NAME_CHARS = 40
export const MAX_CODE_FILE_MB = 2
export const MAX_CODE_FILE_BYTES = MAX_CODE_FILE_MB * BYTES_PER_MB
export const MAX_CODE_FILES = 500
export const MAX_CODE_PROJECT_MB = 25
export const MAX_CODE_PROJECT_BYTES = MAX_CODE_PROJECT_MB * BYTES_PER_MB
export const MAX_SUMMARY_CHARS = 8000
export const PROJECT_META_FILE = '.balaur.json'
export const PROJECT_SUMMARY_FILE = 'SUMMARY.md'
export const PROJECT_SUMMARY_LINE_CHARS = 120

// ── Code conversations (lib/code-threads.ts) ──
export const MAX_CODE_POST_CHARS = 1000
export const MAX_PROGRESS_CHARS = 200
export const MAX_CODE_OPTIONS = 4
export const MAX_CODE_OPTION_CHARS = 40
export const COMPACT_AFTER_ENTRIES = 300
export const COMPACT_KEEP_LAST = 20
export const MAX_THREAD_SENT = 200
export const MAX_INBOUND_REMEMBERED = 50
export const THREAD_FILE = 'thread.jsonl'
export const CHANGELOG_FILE = 'CHANGELOG.md'
export const CODE_THREADS_DIR_NAME = 'code-threads'
export const ENTRY_ID_RANDOM_BYTES = 2
export const MAX_ARCHIVE_SUFFIX = 999

// ── Photo editing (lib/photo-edit.ts: ImageMagick + Real-ESRGAN on the server) ──
export const PHOTO_EDIT_MAX_STEPS = 10
/** Real-ESRGAN's photo model makes the image 4× as wide and high */
export const ENHANCE_SCALE = 4
export const REALESRGAN_MODEL = 'realesrgan-x4plus'
/** The first Vulkan device – the server's graphics chip, not the CPU fallback */
export const REALESRGAN_GPU = '0'
export const REALESRGAN_MODELS_DIR = 'models'
export const ADJUST_LIMIT = 50                 // brightness / contrast −50…50 (%)
export const SHARPEN_MAX = 5                   // sigma
export const RESIZE_MIN_PX = 256
export const RESIZE_MAX_PX = 4096
export const LABEL_MAX_CHARS = 60
export const EDIT_JPEG_QUALITY = 88
/** Blur strength grows with the area: sigma = its shorter side / this, at least MIN_BLUR_SIGMA */
export const BLUR_DIVISOR = 6
export const MIN_BLUR_SIGMA = 4
/** Box line width = the image's shorter side / this, at least MIN_BOX_STROKE */
export const BOX_STROKE_DIVISOR = 150
export const MIN_BOX_STROKE = 2
/** Label text size = the image width / this, at least MIN_LABEL_POINTS; margin = the height / LABEL_MARGIN_DIVISOR */
export const LABEL_SIZE_DIVISOR = 22
export const MIN_LABEL_POINTS = 14
export const LABEL_MARGIN_DIVISOR = 40
export const LABEL_UNDERCOLOR = '#000000A0'
/** Fractions may add up to a hair over 1 from rounding */
export const AREA_EPSILON = 1e-6
/** Time limits per program run: a quick edit, and Real-ESRGAN on a whole photo with the graphics chip */
export const MAGICK_TIMEOUT_MS = 60_000
export const ENHANCE_TIMEOUT_MS = 10 * 60_000
export const EDITS_DIR_NAME = 'edits'
export const PERCENT = 100
/** Characters of a failing program's error output kept for the server log */
export const MAX_PROGRAM_ERROR_CHARS = 300

// ── Saved conversations (lib/conversations.ts) ─────────────────────────────
export const CONVERSATIONS_DIR_NAME = 'conversations'
export const CONVERSATION_META_FILE = 'meta.json'
export const MAX_TURN_CHARS = 4_000          // one turn's text as stored
export const PREVIEW_CHARS = 120             // the list row's last-message line
export const TITLE_FALLBACK_WORDS = 5        // title until Claude names the conversation
export const MAX_TITLE_CHARS = 40
export const MAX_TURN_FILES = 10             // attachments kept with one turn
export const MAX_TURN_ACTIONS = 4            // buttons kept with one reply
export const HYDRATE_TURNS = 20              // earlier turns a session gets when it is not up to date
export const HYDRATE_TURN_CHARS = 500
export const SUMMARY_AFTER_TURNS = 60        // longer threads also carry a summary
export const MAX_CONVERSATION_SUMMARY_CHARS = 1_500
export const MAX_PHONE_PHOTO_CHARS = 120     // a Gallery file name sent with a conversation turn
export const MAX_IMPORT_TURNS = 500          // turns the phone may send in one conversation_append

// ── Audiobooks ──
export const RUNNING_LINE_SHARE = 0.3        // a line on this share of pages is a running header/footer
export const RUNNING_EDGE_LINES = 2          // only a page's first/last lines can be headers or footers
export const MIN_PAGES_FOR_RUNNING = 6       // fewer pages: no header detection (too little to tell)
export const BOOK_CHUNK_CHARS = 600          // text per Kokoro request – short, so a reply never waits long
export const BOOK_SECTION_LINES = 1500       // lines Claude sees per call in the chapter pass
export const MAX_CHAPTER_TITLE_CHARS = 80
export const CLAUDE_PASS_TIMEOUT_MS = 600_000 // one section of the chapter pass may take up to 10 min
export const BOOK_CLAUDE_MODEL = 'sonnet'     // RAYBANCLAUDE_BOOK_MODEL overrides
export const BOOKS_DIR_NAME = 'books'
export const MAX_BOOK_PDF_MB = 300
export const MAX_BOOK_PDF_BYTES = MAX_BOOK_PDF_MB * BYTES_PER_MB
export const SHARE_TIMEOUT_MS = 60_000        // smbclient ls/get; a big PDF over the LAN fits easily
export const BOOK_ID_HEX = 12                 // hex digits of the sha256 in a book id
export const MIN_TEXT_CHARS_PER_PAGE = 100    // less on average: a scanned PDF without a text layer
export const VOICE_WAIT_MS = 500              // book rendering checks this often whether Balaur is speaking
export const PDF_TOOL_TIMEOUT_MS = 120_000
export const FFMPEG_TIMEOUT_MS = 120_000
export const EBOOK_CONVERT_TIMEOUT_MS = 300_000  // Calibre on a long e-book
export const BOOK_COVER_PX = 600
export const BOOK_PARAGRAPH_PAUSE_S = 0.5      // silence between paragraphs – and between two speakers in dialogue
export const BOOK_ELLIPSIS_PAUSE_S = 0.35      // a brief beat where the text trails off ("I don't… know")
export const KOKORO_SAMPLE_RATE = 24_000        // Kokoro's audio, if ffprobe cannot tell
export const MAX_HEADING_LINES = 3            // heading lines at a chapter's start that may repeat its title
export const BOOK_NARRATOR_NAME = 'Lyra'       // who reads the books (shown in the app and dashboard)
export const BOOK_DEFAULT_VOICE = 'af_nicole'  // Lyra's voice: soft, close, female – no head uses it
export const BOOK_DEFAULT_SPEED = 0.95
export const COVER_PAGE_SHARE = 0.6           // a picture covering this share of page 1 makes page 1 the cover
export const POINTS_PER_INCH = 72
export const COVER_FETCH_TIMEOUT_MS = 15_000  // one Open Library request
export const MAX_COVER_MB = 5
export const MAX_COVER_BYTES = MAX_COVER_MB * BYTES_PER_MB
export const COVER_SEARCH_RESULTS = 5         // Open Library results checked for a cover
export const CHAPTER_FILE_DIGITS = 3          // 000.mp3, 001.mp3 …
export const BOOK_TTS_RETRIES = 1
export const BOOK_UPLOAD_PART_MB = 8          // the app sends a PDF in parts of this size (the request limit is 16 MB)
export const BOOK_UPLOAD_PART_BYTES = BOOK_UPLOAD_PART_MB * BYTES_PER_MB
export const MAX_BOOK_NAME_CHARS = 120
export const HTTP_PARTIAL_CONTENT = 206
export const HTTP_RANGE_NOT_SATISFIABLE = 416
export const BOOK_TTS_TIMEOUT_MS = 120_000    // one 600-character book chunk on a slow CPU Kokoro
export const BOOK_TTS_RETRY_PAUSE_MS = 5_000  // breathing room before the one retry of a chunk
// Chatterbox (BOOK_TTS_URL – Lyra's voice, rendered on the PC's graphics card)
export const CHATTERBOX_MAX_CHARS = 3000         // the most text one Chatterbox request takes
export const CHATTERBOX_CHUNK_CHARS = 300        // text per Chatterbox piece: past about 300 characters it loses track and adds noises
export const CHATTERBOX_TEMPERATURE = 0.8        // sampling randomness (its default): 0.6 read monotone; the clean-up and Whisper deal with the odd sounds
// OmniVoice (Lyra's voice since 2026-12-17, omnivoice/ in the repo – on the PC next to Chatterbox)
export const OMNIVOICE_PORT = 4124               // its port on the PC; the address is BOOK_TTS_URL's host unless BOOK_OMNIVOICE_URL says otherwise
export const OMNIVOICE_SPEECH_PATH = '/v1/audio/speech'
export const OMNIVOICE_BANK_PATH = '/voicebank'     // the voice bank's voices (server.py), for a book's cast
export const OMNIVOICE_BANK_TIMEOUT_MS = 15_000
export const LOCAL_HOST = '127.0.0.1'               // a service on this machine only
export const OMNIVOICE_VENV = 'omnivoice'          // ~/omnivoice: OmniVoice installed on the Balaur server (omnivoice/server-setup.sh)
export const OMNIVOICE_START_WAIT_MS = 600_000      // at start, the books wait this long for OmniVoice on this server to load
export const OMNIVOICE_START_POLL_MS = 15_000
export const OMNIVOICE_RESTARTS = 3                // OmniVoice on the server is started again this often if it stops
export const OMNIVOICE_RESTART_DELAY_MS = 60_000
export const OMNIVOICE_TIMEOUT_MS = 1_200_000      // one 300-character piece; on the server's processor that can take minutes
export const OMNIVOICE_GUIDANCE = 1.5            // looser than OmniVoice's 2: the user chose this reading (version 4 of five)
export const OMNIVOICE_DENOISE = false           // OmniVoice's "cleaner speech" token made Lyra over-enunciate; the user chose her without it
export const OMNIVOICE_FEATURES_HEADER = 'X-Balaur-OmniVoice' // what the PC's server.py applies, e.g. "denoise"
export const OMNIVOICE_DENOISE_FEATURE = 'denoise'
// Lyra's retrained model (omni-voice-natural): round 3's steps 300 and 500 blended, chosen by ear 2026-12-21 at guidance
// 1.5. The PC installs it with omnivoice-setup.ps1 -Model lyra-r3; BOOK_OMNIVOICE_MODEL names another, "any" takes any.
export const OMNIVOICE_MODEL = 'lyra-r3'
export const OMNIVOICE_ANY_MODEL = 'any'
// The PC's Qwen3-TTS reader (omni-voice-natural balaur/qwen_server.py, BOOK_OMNIVOICE_MODEL=qwen-velvet) answers in
// OmniVoice's place; it reads names as written – OmniVoice's bracketed sound codes would be read out letter by letter
export const QWEN_MODEL_PREFIX = 'qwen-'
/** Words the Qwen reader says wrong, spelled the way they sound (the user, 2026-12-23); the PC's reader does the same */
export const QWEN_SAY: Readonly<Record<string, string>> = { agatha: 'aggatha' }
export const QWEN_CLOSE_VERB = 'cloze'   // "close the door" (she said "clos", like "clause")
export const QWEN_CLOSE_NEAR = 'cloase'  // "so close to him" (the user picked it by ear, velvet-say 2026-12-24; "clohss" still came out "clos")
// velvet's pauses (the Qwen reader, lean): her own timing stays, only plainly overlong pauses are cut (the user: Lyra's
// limits cut her short, and cut pauses "abruptly stop instead of slowing to an end")
export const QWEN_GAP_WORD_S = 0.8      // between two words of a phrase
export const QWEN_GAP_LIST_S = 0.35     // after a comma in a list: quick beats, not full stops
export const QWEN_GAP_PHRASE_S = 1.0    // after a comma, semicolon, colon, dash or ellipsis
export const QWEN_GAP_SENTENCE_S = 1.2  // between two sentences, and at a natural break
export const OMNIVOICE_MODEL_FEATURE = 'model='     // "model=lyra-relaxed": the retrained model the PC runs (BOOK_OMNIVOICE_MODEL must match)
export const OMNIVOICE_MIN_GUIDANCE = 1
export const OMNIVOICE_MAX_GUIDANCE = 4
export const OMNIVOICE_CHUNK_CHARS = 450         // a paragraph in one piece where it fits (about 30 s – OmniVoice splits longer audio itself)
/**
 * velvet's chapters as the user chose them (2026-12-24, from 7-lean-warmer polished). Her words end within 40-60 ms
 * into dead silence (a narrator takes 150-250 ms): reflections within 26 ms at half the strength let them trail off
 * without a room (out to 97 ms was heard as an echo); a faint room tone (about -68 dB, white noise through a gentle
 * low-pass) makes the pauses a hush, not digital silence (-60 dB was static, -80 dead silence). A filter graph over
 * the joined chapter (input 0), its result labelled [out]
 */
export const QWEN_FINISH_FILTER = '[0:a]aecho=1.0:0.95:9|17|26:0.10|0.06|0.035[v];'
  + 'anoisesrc=color=white:amplitude=0.0027:sample_rate=24000,lowpass=f=500:poles=1[n];'
  + '[v][n]amix=inputs=2:duration=first:normalize=0[out]'
export const QWEN_CHUNK_CHARS = 650              // the Qwen reader reads a request in one go (up to 700): most paragraphs whole
export const OMNIVOICE_MIN_SPEED = 0.5           // BOOK_OMNIVOICE_SPEED: 1 is her own pace
export const OMNIVOICE_MAX_SPEED = 2
export const NARRATOR_CLIP_RATE = 48_000          // Lyra's voice clip is kept at the studio recording's 48 kHz
export const NARRATOR_CLIP_TIMEOUT_MS = 60_000    // one request while building Lyra's voice clip
export const NARRATOR_CLIP_MAX_BYTES = 5_000_000  // each recording is about 1 MB
export const CHATTERBOX_DEFAULT_EXPRESSION = 0.6 // `exaggeration`: 0.5 is neutral, higher is livelier ("Whoa!")
export const CHATTERBOX_MIN_EXPRESSION = 0.25
export const CHATTERBOX_MAX_EXPRESSION = 2
export const CHATTERBOX_DEFAULT_PACE = 0.4       // `cfg_weight`: lower is slower and more deliberate
export const CHATTERBOX_MIN_PACE = 0
export const CHATTERBOX_MAX_PACE = 1
export const CHATTERBOX_TIMEOUT_MS = 300_000     // one 600-character chunk, with room for the model loading on first use
export const WAV_FORMAT_OFFSET = 8               // "WAVE" follows "RIFF" and the 4-byte size
export const BOOK_MP3_BITRATE = '64k'            // book audio (speech, mono) – Chatterbox's WAV is encoded to this
export const VOICE_SERVER_RETRY_MS = 600_000     // a book stopped because the PC was off is tried again this often
// Expressive reading: Claude rates each spoken line 0–3 and picks the meaning of words like "tear" (lib/book-labels.ts)
export const BOOK_LABEL_MODEL = 'haiku'          // a simple rating task – the small, fast model
export const LABEL_SECTION_CHARS = 12_000        // chapter text Claude rates in one call
export const LABEL_PASS_TIMEOUT_MS = 300_000
export const NARRATION_LEVEL = 1                 // narration, and a spoken line said in a normal voice
export const CAST_FADE_IN_S = 0.01               // a character's piece fades in and out, so a cut edge never clicks
export const CAST_FADE_OUT_S = 0.02
export const CAST_PIECE_FILTER = 'highpass=f=80'  // rumble and mic pops below 80 Hz out of a character's piece (the bank's readers recorded at home)
export const CAST_FILE = 'cast.json'             // a book's cast: character → description, lines, bank voice (the user may edit it)
export const CAST_MIN_LINES = 3                  // a character with this many lines in the book gets a voice of their own; fewer stay with Lyra
export const CAST_RETRIES = 1                    // Claude's voice picks asked once more when nothing in the answer was usable
export const BANK_VOICE_PREFIX = 'bank-'         // a bank voice on the PC's OmniVoice server: "bank-m07"
export const BANK_TEXT_MAX_CHARS = 200           // a bank voice's description or notes, as sent to Claude
export const LABELS_VERSION = 2                  // labels files with speakers, paces and characters (version 1 had none: asked again)
export const MANNER_MAX_CHARS = 60               // a character's manner of speaking, as Claude describes it
export const NAMES_FILE = 'names.json'          // a book's name sounds (CMU phonemes), set once per name so a name always sounds the same
export const NAME_MIN_LETTERS = 3              // shorter name words (Jo, Al) are left to the voice
export const NAME_SIBILANT_END = ['S', 'Z', 'SH', 'ZH', 'CH', 'JH'] as const  // a possessive after these is "-iz"
export const NAME_VOICELESS_END = ['P', 'T', 'K', 'F', 'TH'] as const  // a possessive after these is "-s"
export const NORMAL_PACE = 0                     // a quote's pace: −2 very slow … 0 normal … +2 rushed
/** OmniVoice speed for a quote's pace (−2 … +2); kept gentle so nothing sounds sped up or slowed down */
export const PACE_SPEEDS: Readonly<Record<number, number>> = { [-2]: 0.85, [-1]: 0.93, 0: 1, 1: 1.07, 2: 1.15 }
export const MAX_LEVEL = 3                       // shouting, shocked, delighted
export const QUIET_EXPRESSION = 0.4              // level 0 (flat, whispered, sad): exaggeration / cfg_weight
export const QUIET_PACE = 0.5
export const LIVELY_EXPRESSION = 0.8             // level 2 (raised, emphatic); higher made short lines run on into noise
export const LIVELY_PACE = 0.4
export const INTENSE_EXPRESSION = 1.0            // level 3
export const INTENSE_PACE = 0.35
export const CHATTERBOX_SLOW_CHARS_PER_SECOND = 10 // slower than Lyra ever reads: a take longer than this has a tail
export const CHATTERBOX_TAIL_ROOM_S = 1.2        // breath and pauses a piece may add before it counts as a tail
export const CHATTERBOX_TAKES = 3                // tries for one piece without a tail
export const WAV_HEADER_BYTES = 44
export const WAV_BYTE_RATE_OFFSET = 28
export const WAV_RIFF_SIZE_OFFSET = 4
export const WAV_CHANNELS_OFFSET = 22
export const WAV_SAMPLE_RATE_OFFSET = 24
export const WAV_BITS_OFFSET = 34
export const PCM16_BITS = 16
export const PCM16_BYTES = 2
export const PCM16_FULL_SCALE = 32768
export const TAKE_FRAME_S = 0.04                 // 40 ms frames for the hiss and hum checks
export const HISS_FLOOR = 0.00025                // RMS above about −72 dBFS: faint hiss still counts, digital silence does not
export const HISS_CROSSINGS = 0.18               // share of samples crossing zero: a voice 0.02–0.10, Chatterbox's hiss 0.2–0.5
export const HISS_RUN_S = 0.6                    // an "s" or a breath is shorter; hiss this long is noise
export const HISS_LEAD_ZONE_S = 0.3              // hiss starting this close to a take's start is a lead-in
export const HISS_END_ZONE_S = 0.8               // hiss ending this close to its end is a run-on (a click may follow)
export const HUM_FLOOR = 0.003                   // a hum is clearly audible: above about −50 dBFS
export const HUM_STEP_DB = 4.5                   // words jump more than this between frames; a moan glides
export const HUM_RUN_S = 0.8                     // a held vowel is shorter; a glide this long is a hum
export const DB_PER_DECADE = 20
export const REDO_NARRATOR = 'narrator'          // readBy "narrator" in book-redo.json: the book goes back to the narrator's voice
export const SAMPLE_TEXT_MAX_CHARS = 20000       // the longest text a voice sample in book-redo.json may have
export const CHAPTERS_DIR = 'chapters'           // a book's chapter texts and labels
export const REDO_ID_MAX = 200                   // longest id or title in a book-redo request
export const BLAST_VOICE_FLOOR = 0.01            // frames above −40 dBFS make up a take's usual voice
export const BLAST_ABOVE_DB = 10                 // this far above the usual voice is a blast…
export const BLAST_RUN_S = 0.2                   // …when it lasts this long (stressed words: up to 0.12 s; the fart: 0.28 s)
/**
 * Light polish on Lyra's voice before it is encoded (the user chose it from a before/after clip): low rumble cut at 80 Hz,
 * +2.5 dB presence at 3.5 kHz, gentle 2:1 compression with makeup gain back to about −18 LUFS, peaks held at −3 dBFS
 */
export const BOOK_VOICE_POLISH = 'highpass=f=80,equalizer=f=3500:t=q:w=1.2:g=2.5,acompressor=threshold=-24dB:ratio=2:attack=10:release=150:makeup=2.15,alimiter=limit=0.708:level=disabled'
export const HELD_AUDIO = 'held'                 // a held chapter's audio field: kept back, not voiced until released
export const GAP_MAX_WORD_S = 0.1               // the longest silence between two words of a phrase (the user's pick: 0.05 was a touch too tight)
export const GAP_MAX_BREAK_S = 0.7              // …at a natural break between word strings: her own pause stays, up to a sentence pause
export const GAP_MAX_LIST_S = 0.2               // …after a comma in a list ("oranges, pears, and plums"): a quick beat
export const LIST_ITEM_WORDS = 3                 // a list's items are this many words at most
export const GAP_MAX_PHRASE_S = 0.35            // …after a comma, semicolon, colon or dash
export const GAP_MAX_SENTENCE_S = 0.7           // …between two sentences in one piece
export const BREAK_MARK_CHAR = '|'                // marks a natural break in the text Whisper checks
export const BREAK_PAIR_MAX_CHARS = 60           // a break's two words, at most
export const BREAKS_FILE = 'breaks.json'
export const GAP_FRAME_S = 0.01                 // pauses between words are measured in 10 ms frames
export const GAP_SLACK_S = 0.01                 // a pause this little over its limit stays (10 ms frames measure a little long)
export const GAP_SEARCH_S = 0.2                 // Whisper's word times are off by up to this: the pause is looked for this far around them
export const WORD_KEEP_BEFORE_S = 0.1            // Lyra's audio kept from this long before the first word Whisper hears…
export const WORD_KEEP_AFTER_S = 0.15            // …to this long after a sentence's last word, then moved to where her voice really stops:
export const WORD_EDGE_QUIET_S = 0.12            // a voice has stopped once it stays below the quiet floor this long (dips inside words are shorter)
export const WORD_TAIL_MAX_S = 0.5               // a word's end is followed at most this far past Whisper's end (its ends can be early)
export const WORD_ONSET_MAX_S = 0.3              // a word's start is followed back at most this far before Whisper's start
export const WORD_MATCH_SHARE = 0.8              // share of a piece's words Whisper must hear, the last one among them, else it is read again
export const WORD_END_MISHEARD = 2              // last words of a piece Whisper may hear as other words (names: Tish as Tush)
export const WORD_CHECK_MIN_WORDS = 4            // a piece this short is never read again for a misheard word
export const WORD_FAULT_S = 10                   // a take with words missing loses to any take with only noise faults
export const WORD_LISTEN_TIMEOUT_MS = 120_000    // one piece transcribed by Whisper on the server's processor
export const EAR_READY_WAIT_MS = 30_000          // a take waits this long for Whisper's model to load, else it is judged by sound alone
export const EAR_MAX_FAILS = 3                   // Whisper dying or hanging this often turns the ear off until the channel restarts
export const QUIET_FLOOR = 0.004                 // below about −48 dBFS no word is spoken: Chatterbox's whispers in pauses sit at −53…−65
export const QUIET_RUN_S = 0.2                   // a pause this long is silenced (gaps between words are shorter)
export const QUIET_ISLAND_MAX_S = 0.5           // a sound this short alone between pauses…
export const QUIET_ISLAND_BELOW_DB = 15          // …and this far under the usual voice is noise (blips left at −30…−43 dBFS; words −10…−18)
export const JOIN_EDGE_S = 0.06                  // silence kept where a sentence runs on from one piece into the next (both sides: ~0.12 s)
export const QUIET_FADE_S = 0.01                 // fade into and out of a silenced pause, so it does not click
// Where a long pause is shortened, most of what is kept is its start (her voice trailing off), and that tail fades out
// slowly: a 10 ms fade in the middle of the cut cut her off ("the audio abruptly stops instead of slowing to an end")
export const GAP_KEEP_TAIL_SHARE = 0.7          // share of the kept pause before the cut (the rest is before the next word)
export const GAP_TAIL_FADE_S = 0.12             // the fade-out before the cut
export const PACE_SAMPLES = 200                  // clean takes kept to learn Lyra's pace
export const PACE_MIN_SAMPLES = 20               // learnt pace used from this many on
export const PACE_ALLOWANCE = 1.5                // a take may be this much slower than Lyra's usual pace…
export const PACE_ROOM_S = 0.6                   // …plus this, before the rest counts as a tail
