/**
 * All regular expressions of the channel server in one place.
 * Each regex carries a description, examples and a pre-filled tester link.
 * Generated – please update the examples when making changes.
 */

// A KEY=value line from the .env. Matches: "ELEVENLABS_API_KEY=abc → ("ELEVENLABS_API_KEY", "abc")"; rejects: "# Kommentar".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cs%2A%28%5BA-Z0-9_%5D%2B%29%5Cs%2A%3D%5Cs%2A%28.%2A%3F%29%5Cs%2A%24&flags=m&testString=ELEVENLABS_API_KEY%3Dabc%0A%23%20Kommentar
export const ENV_LINE = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/

// Surrounding quotes of a .env value (are removed). Matches: "\"abc\"" → abc; rejects: "abc (stays unchanged)".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%22%27%5D%7C%5B%22%27%5D%24&flags=gm&testString=%22abc%22%0Aabc
export const ENV_QUOTES = /^["']|["']$/g

// Line break, Windows (CRLF) or Unix (LF). Matches: "a\r\nb" → ["a", "b"]; rejects: "ab" (no line break).
// https://regex101.com/?flavor=javascript&regex=%5Cr%3F%5Cn&flags=m&testString=a%0D%0Ab%0Aab
export const LINE_BREAK = /\r?\n/

// Channel token: 16–128 characters from letters, digits, _ and -. Matches: "3f9ac01d77e2b4a5c6d7e8f901234567"; rejects: "kurz", "token mit leerzeichen".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B16%2C128%7D%24&flags=m&testString=3f9ac01d77e2b4a5c6d7e8f901234567%0Akurz%0Atoken%20mit%20leerzeichen
export const TOKEN = /^[A-Za-z0-9_-]{16,128}$/

// Control characters except tab and line break (are removed). Matches: "a\u0007b" → "ab"; rejects: "a\nb" (line break is kept).
// https://regex101.com/?flavor=javascript&regex=%5B%5Cu0000-%5Cu0008%5Cu000B%5Cu000C%5Cu000E-%5Cu001F%5Cu007F%5D&flags=gm&testString=a%07b%0Aa%0Ab
export const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

// Message ID: 1–64 characters from letters, digits and . _ : -. Matches: "ios-1729273000.5", "rc1a2b-7"; rejects: "../etc/passwd", "id mit leerzeichen".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9._%3A-%5D%7B1%2C64%7D%24&flags=m&testString=ios-1729273000.5%0Arc1a2b-7%0A..%2Fetc%2Fpasswd%0Aid%20mit%20leerzeichen
export const MESSAGE_ID = /^[A-Za-z0-9._:-]{1,64}$/

// Everything except letters, digits, spaces and & / + . _ - (removed from mode names). Matches: "Elektriker 🔌" → "Elektriker "; rejects: "Kfz-Mechaniker" (stays unchanged).
// https://regex101.com/?flavor=javascript&regex=%5B%5E%5Cp%7BL%7D%5Cp%7BN%7D%20%26%2F%2B._-%5D&flags=gum&testString=Elektriker%20%F0%9F%94%8C%0AKfz-Mechaniker
export const MODE_NAME_DISALLOWED = /[^\p{L}\p{N} &\/+._-]/gu

// HEIC/HEIF brand in bytes 4–11 of an image file. Matches: "ftypheic", "ftypmif1"; rejects: "ftypmp42 (MP4 video)".
// https://regex101.com/?flavor=javascript&regex=%5Eftyp%28heic%7Cheix%7Cmif1%7Cmsf1%29%24&flags=m&testString=ftypheic%0Aftypmif1%0Aftypmp42
export const HEIC_BRAND = /^ftyp(heic|heix|mif1|msf1)$/

// Base64 text (standard alphabet, line breaks allowed). Matches: "/9j/4AAQSkZJRg=="; rejects: "abc$%".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9%2B%2F%3D%5Cr%5Cn%5D%2B%24&flags=m&testString=%2F9j%2F4AAQSkZJRg%3D%3D%0Aabc%24%25
export const BASE64 = /^[A-Za-z0-9+\/=\r\n]+$/

// Simple file name without path parts. Matches: "tts-1729273000-ab12cd34.mp3"; rejects: "../geheim.txt (contains /)", "a b.mp3".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9._-%5D%7B1%2C100%7D%24&flags=m&testString=tts-1729273000-ab12cd34.mp3%0A..%2Fgeheim.txt%0Aa%20b.mp3
export const FILE_NAME = /^[A-Za-z0-9._-]{1,100}$/

// ElevenLabs API key: 20–128 characters from letters, digits, _ and -. Matches: "sk_0123456789abcdef01234567"; rejects: "mein key", "zu-kurz".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%7B20%2C128%7D%24&flags=m&testString=sk_0123456789abcdef01234567%0Amein%20key%0Azu-kurz
export const ELEVENLABS_KEY = /^[A-Za-z0-9_-]{20,128}$/

// ElevenLabs voice ID: 10–40 letters/digits. Matches: "XB0fDUnXU5powFXDhCwa"; rejects: "stimme-1".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9%5D%7B10%2C40%7D%24&flags=m&testString=XB0fDUnXU5powFXDhCwa%0Astimme-1
export const VOICE_ID = /^[A-Za-z0-9]{10,40}$/

// Voice of an OpenAI-compatible TTS server: 1–64 letters, digits and _ + . -. Matches: "af_heart", "af_bella+af_sky", "alloy"; rejects: "voice with spaces", "a/b".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_%2B.%5C-%5D%7B1%2C64%7D%24&flags=m&testString=af_heart%0Aaf_bella%2Baf_sky%0Aalloy%0Avoice%20with%20spaces%0Aa%2Fb
export const TTS_VOICE = /^[A-Za-z0-9_+.\-]{1,64}$/

// Model of an OpenAI-compatible TTS server: 1–64 letters, digits and _ . : -. Matches: "kokoro", "tts-1", "gpt-4o-mini-tts"; rejects: "model name", "../x".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_.%3A%5C-%5D%7B1%2C64%7D%24&flags=m&testString=kokoro%0Atts-1%0Agpt-4o-mini-tts%0Amodel%20name%0A..%2Fx
export const TTS_MODEL = /^[A-Za-z0-9_.:\-]{1,64}$/

// Phone number with optional +, spaces, parentheses, / and -. Matches: "+49 170 1234567", "(0170) 123-456"; rejects: "abc", "123".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2B%3F%5B0-9%20%28%29%2F-%5D%7B5%2C25%7D%24&flags=m&testString=%2B49%20170%201234567%0A%280170%29%20123-456%0Aabc%0A123
export const PHONE = /^\+?[0-9 ()\/-]{5,25}$/

// Email address or Apple ID. Matches: "max.muster@icloud.com"; rejects: "max@", "max@icloud".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9._%25%2B-%5D%7B1%2C64%7D%40%5BA-Za-z0-9.-%5D%7B1%2C190%7D%5C.%5BA-Za-z%5D%7B2%2C24%7D%24&flags=m&testString=max.muster%40icloud.com%0Amax%40%0Amax%40icloud
export const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/

// Everything except digits and + (removed from phone numbers). Matches: "+49 (170) 123" → "+49170123"; rejects: "+49170123" (stays unchanged).
// https://regex101.com/?flavor=javascript&regex=%5B%5E0-9%2B%5D&flags=gm&testString=%22%2B49%0A%2B49170123
export const NON_PHONE_CHARS = /[^0-9+]/g

// IPv4 address in dotted notation. Matches: "192.168.1.20"; rejects: "192.168.1", "192.168.1.20/24".
// https://regex101.com/?flavor=javascript&regex=%5E%28%5Cd%7B1%2C3%7D%5C.%29%7B3%7D%5Cd%7B1%2C3%7D%24&flags=m&testString=192.168.1.20%0A192.168.1%0A192.168.1.20%2F24
export const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/

// Hostname made of labels with letters, digits and -. Matches: "mein-pc.local", "desktop"; rejects: "evil.com/x", "a b".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9-%5D%7B1%2C63%7D%28%5C.%5BA-Za-z0-9-%5D%7B1%2C63%7D%29%2A%24&flags=m&testString=mein-pc.local%0Adesktop%0Aevil.com%2Fx%0Aa%20b
export const HOSTNAME = /^[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63})*$/

// Port at the end of a Host header (is removed). Matches: "localhost:18790" → "localhost"; rejects: "localhost" (stays unchanged).
// https://regex101.com/?flavor=javascript&regex=%3A%5Cd%2B%24&flags=m&testString=localhost%3A18790%0Alocalhost
export const PORT_SUFFIX = /:\d+$/

// Home network address range 192.168.0.0/16. Matches: "192.168.178.20"; rejects: "192.169.1.1".
// https://regex101.com/?flavor=javascript&regex=%5E192%5C.168%5C.&flags=m&testString=192.168.178.20%0A192.169.1.1
export const LAN_192 = /^192\.168\./

// Private address range 10.0.0.0/8. Matches: "10.0.0.7"; rejects: "100.64.0.1".
// https://regex101.com/?flavor=javascript&regex=%5E10%5C.&flags=m&testString=10.0.0.7%0A100.64.0.1
export const LAN_10 = /^10\./

// Private address range 172.16.0.0/12. Matches: "172.20.1.5"; rejects: "172.32.0.1".
// https://regex101.com/?flavor=javascript&regex=%5E172%5C.%281%5B6-9%5D%7C2%5Cd%7C3%5B01%5D%29%5C.&flags=m&testString=172.20.1.5%0A172.32.0.1
export const LAN_172 = /^172\.(1[6-9]|2\d|3[01])\./

// CGNAT range 100.64.0.0/10 (e.g. Tailscale). Matches: "100.101.5.2"; rejects: "100.128.0.1".
// https://regex101.com/?flavor=javascript&regex=%5E100%5C.%286%5B4-9%5D%7C%5B7-9%5D%5Cd%7C1%5B01%5D%5Cd%7C12%5B0-7%5D%29%5C.&flags=m&testString=100.101.5.2%0A100.128.0.1
export const CGNAT_100 = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./

// Link-local address 169.254.0.0/16 (not reachable from the phone). Matches: "169.254.10.3"; rejects: "192.168.1.2".
// https://regex101.com/?flavor=javascript&regex=%5E169%5C.254%5C.&flags=m&testString=169.254.10.3%0A192.168.1.2
export const LINK_LOCAL = /^169\.254\./

// Name of a virtual network adapter (WSL, Hyper-V, VMs, Docker, VPN). Matches: "vEthernet (WSL)", "VirtualBox Host-Only"; rejects: "WLAN", "Ethernet".
// https://regex101.com/?flavor=javascript&regex=vethernet%7Cwsl%7Chyper-v%7Cvirtualbox%7Cvmware%7Cvbox%7Cdocker%7Cbr-%7Cutun%7Cloopback%7Cnpcap%7Czerotier&flags=im&testString=vEthernet%0AVirtualBox%20Host-Only%0AWLAN%0AEthernet
export const VIRTUAL_IFACE = /vethernet|wsl|hyper-v|virtualbox|vmware|vbox|docker|br-|utun|loopback|npcap|zerotier/i

// Tailscale adapter (stays usable despite VPN). Matches: "Tailscale"; rejects: "Ethernet".
// https://regex101.com/?flavor=javascript&regex=tailscale&flags=im&testString=Tailscale%0AEthernet
export const TAILSCALE_IFACE = /tailscale/i

// Permission ID from Claude Code: exactly 5 lowercase letters a–z without l. Matches: "tbxkq"; rejects: "abcdl (contains l)", "ABCDE".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-km-z%5D%7B5%7D%24&flags=m&testString=tbxkq%0Aabcdl%0AABCDE
export const PERMISSION_ID = /^[a-km-z]{5}$/

// Time in 24-hour format HH:MM. Matches: "07:30", "23:59", "6:05"; rejects: "24:00", "7.30", "07:60".
// https://regex101.com/?flavor=javascript&regex=%5E%28%5B01%5D%3F%5Cd%7C2%5B0-3%5D%29%3A%5B0-5%5D%5Cd%24&flags=m&testString=07%3A30%0A23%3A59%0A6%3A05%0A24%3A00%0A7.30%0A07%3A60
export const CLOCK_TIME = /^([01]?\d|2[0-3]):[0-5]\d$/

// Date in the format YYYY-MM-DD (for reminders). Matches: "2026-10-20", "2027-01-31"; rejects: "20.10.2026", "2026-13-01", "26-10-20".
// https://regex101.com/?flavor=javascript&regex=%5E20%5Cd%7B2%7D-%280%5B1-9%5D%7C1%5B0-2%5D%29-%280%5B1-9%5D%7C%5B12%5D%5Cd%7C3%5B01%5D%29%24&flags=m&testString=2026-10-20%0A2027-01-31%0A20.10.2026%0A2026-13-01%0A26-10-20
export const ISO_DATE = /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

// Wi-Fi adapter (preferred because the phone is usually on Wi-Fi). Matches: "WLAN", "Wi-Fi", "en0"; rejects: "Ethernet 2".
// https://regex101.com/?flavor=javascript&regex=wi-%3Ffi%7Cwlan%7Cwireless%7Cen0&flags=im&testString=WLAN%0AWi-Fi%0Aen0%0AEthernet%202
export const WIFI_IFACE = /wi-?fi|wlan|wireless|en0/i

// Whitespace after the end of a sentence (. ! ? …) – where an answer is split for faster speech. Matches: "Sure. The pie" → split after "Sure."; rejects: "3.50 dollars" (no space after the dot).
// https://regex101.com/?flavor=javascript&regex=%28%3F%3C%3D%5B.%21%3F%E2%80%A6%5D%29%5Cs%2B&flags=gu&testString=Sure.%20The%20pie%20bakes%20for%2045%20minutes%21%20Ready%3F%0AIt%20costs%203.50%20dollars
export const SENTENCE_GAP = /(?<=[.!?…])\s+/u

// Whitespace after a clause break (, ; : – —) – a long first sentence is voiced from here on separately.
// Matches: "at the bottom, and if" → split after "bottom,"; rejects: "1,000 dollars" (no space after the comma).
// https://regex101.com/?flavor=javascript&regex=%28%3F%3C%3D%5B%2C%3B%3A%E2%80%93%E2%80%94%5D%29%5Cs%2B&flags=gu&testString=at%20the%20bottom%2C%20and%20if%0A1%2C000%20dollars
export const CLAUSE_GAP = /(?<=[,;:–—])\s+/u

// Characters not allowed in a note name (everything except letters, digits, space, _ and -). Matches: "!" in "Cut list!", "/" in "3/4"; rejects: "Oak shelf 2".
// https://regex101.com/?flavor=javascript&regex=%5B%5E%5Cp%7BL%7D%5Cp%7BN%7D%20_-%5D&flags=gu&testString=Cut%20list%21%0A3%2F4%22%20screws%0AOak%20shelf%202
export const NOTE_NAME_DISALLOWED = /[^\p{L}\p{N} _-]/gu

// Runs of spaces (collapsed to one in note names). Matches: "  " in "Oak  shelf"; rejects: "Oak shelf".
// https://regex101.com/?flavor=javascript&regex=%5Cs%7B2%2C%7D&flags=g&testString=Oak%20%20shelf%0AOak%20shelf
export const MULTI_SPACE = /\s{2,}/g

// One folder segment of a notes path. Matches: "garage", "Job_site-2"; rejects: "..", ".hidden", "" (empty).
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9%5D%5BA-Za-z0-9%20_-%5D%7B0%2C39%7D%24&flags=m&testString=garage%0AJob_site-2%0A..%0A.hidden
export const NOTE_FOLDER_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/

// A note file. Matches: "Screws.md"; rejects: "photo.jpg", "notes.txt".
// https://regex101.com/?flavor=javascript&regex=%5C.md%24&flags=im&testString=Screws.md%0Aphoto.jpg%0Anotes.txt
export const NOTE_FILE = /\.md$/i

// Path separators in a relative path as returned by readdir (both / and \ on Windows). Matches: "/" in "garage/Screws.md", "\" in "garage\Screws.md".
// https://regex101.com/?flavor=javascript&regex=%5B%5C%5C%2F%5D&flags=g&testString=garage%2FScrews.md%0Agarage%5CScrews.md
export const PATH_SEPARATOR = /[\\/]/g

// Home Assistant entity ID (domain.object_id). Matches: "light.garage", "todo.alexa_shopping_list"; rejects: "Light.Garage", "light/garage", "garage".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z_%5D%2B%5C.%5Ba-z0-9_%5D%2B%24&flags=m&testString=light.garage%0Atodo.alexa_shopping_list%0ALight.Garage%0Alight%2Fgarage%0Agarage
export const HA_ENTITY_ID = /^[a-z_]+\.[a-z0-9_]+$/

// Base URL of Home Assistant (no path). Matches: "http://192.168.1.190:8123", "https://ha.local"; rejects: "ftp://ha", "http://ha:8123/api".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3F%3A%5C%2F%5C%2F%5BA-Za-z0-9.-%5D%2B%28%3A%5Cd%7B1%2C5%7D%29%3F%5C%2F%3F%24&flags=m&testString=http%3A%2F%2F192.168.1.190%3A8123%0Ahttps%3A%2F%2Fha.local%0Aftp%3A%2F%2Fha%0Ahttp%3A%2F%2Fha%3A8123%2Fapi
export const HA_BASE_URL = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?\/?$/

// Trailing slash of a URL. Matches: "/" at the end of "http://ha:8123/"; rejects: "http://ha:8123".
// https://regex101.com/?flavor=javascript&regex=%5C%2F%24&flags=m&testString=http%3A%2F%2Fha%3A8123%2F%0Ahttp%3A%2F%2Fha%3A8123
export const TRAILING_SLASH = /\/$/

// Long-lived Home Assistant access token (a JWT: three Base64URL parts). Matches: "eyJhbGciOi.eyJpc3Mi.abc-_1"; rejects: "my token", "abc".
// https://regex101.com/?flavor=javascript&regex=%5E%5BA-Za-z0-9_-%5D%2B%5C.%5BA-Za-z0-9_-%5D%2B%5C.%5BA-Za-z0-9_-%5D%2B%24&flags=m&testString=eyJhbGciOi.eyJpc3Mi.abc-_1%0Amy%20token%0Aabc
export const HA_TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

// Whitespace between words (to split a search into words). Matches: " " in "garage light"; rejects: "garage".
// https://regex101.com/?flavor=javascript&regex=%5Cs%2B&flags=gu&testString=garage%20light%0Agarage
export const WHITESPACE_RUN = /\s+/u

// Phone number for a contact button. Matches: "+1 555 0100", "(555) 010-0199"; rejects: "call me", "12".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%2B%3F%5B%5Cd%20%28%29.-%5D%7B6%2C20%7D%24&flags=m&testString=%2B1%20555%200100%0A%28555%29%20010-0199%0Acall%20me%0A12
export const CONTACT_PHONE = /^\+?[\d ().-]{6,20}$/

// E-mail address for a contact button (simple form). Matches: "john@example.com"; rejects: "john@", "john example.com".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5E%5Cs%40%5D%2B%40%5B%5E%5Cs%40%5D%2B%5C.%5B%5E%5Cs%40%5D%2B%24&flags=m&testString=john%40example.com%0Ajohn%40%0Ajohn%20example.com
export const CONTACT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// A head's display name (dashboard). Matches: "Atlas", "Mary Jo", "Zoë"; rejects: "Atlas!", "" (empty), "<b>".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cp%7BL%7D%5B%5Cp%7BL%7D%20%27-%5D%7B0%2C19%7D%24&flags=mu&testString=Atlas%0AMary%20Jo%0AZo%C3%AB%0AAtlas%21%0A%3Cb%3E
export const HEAD_NAME = /^\p{L}[\p{L} '-]{0,19}$/u

// A question for the main session (Atlas's specialist topics, the server, code, Google Docs/Drive, photo edits): the quick Haiku session leaves these alone.
// Matches: "Why does my bread not rise?", "Is this wire safe?", "Check the server logs", "New code project", "Make me a Google Doc of this", "Enhance that last photo", "Crop it to the sign"; rejects: "Tell me a joke about cats", "What time is sunset?", "Who was the first doctor on the moon?".
// https://regex101.com/?flavor=javascript&regex=%5Cb%28%3F%3Abak%28%3F%3Ae%7Ces%7Ced%7Cing%29%7Cbread%7Cdough%7Csourdough%7Celectric%5Cw%2A%7Cwir%28%3F%3Ae%7Ces%7Cing%29%7Coutlets%3F%7Cbreakers%3F%7Ccircuits%3F%7Cvolt%5Cw%2A%7Camps%3F%7Camperage%7Cplumb%5Cw%2A%7Cpipes%3F%7Cleak%5Cw%2A%7Cfaucets%3F%7Cdrains%3F%7Chvac%7Cfurnace%7Cthermostat%7Cengine%7Cbrakes%3F%7Ctorque%7Csolder%5Cw%2A%7Cresistors%3F%7Csafety%7Cosha%7Ccontract%7Clease%7Ctax%28%3F%3Aes%29%3F%7Clegal%7Cmedic%5Cw%2A%7Cdos%28%3F%3Ae%7Cage%29%7Csymptoms%3F%7Cserver%7Clogs%3F%7Crestart%7Ccode%7Ccoding%7Cprojects%3F%7Cgoogle%7Cdocs%3F%7Cdocuments%3F%7Cenhanc%5Cw%2A%7Ccrop%5Cw%2A%7Csharpen%5Cw%2A%7Cblur%5Cw%2A%29%5Cb&flags=iu&testString=Why%20does%20my%20bread%20not%20rise%3F%0AIs%20this%20wire%20safe%20to%20touch%3F%0ACheck%20the%20server%20logs%0ANew%20code%20project%0AMake%20me%20a%20Google%20Doc%20of%20this%0APut%20this%20in%20a%20document%0AEnhance%20that%20last%20photo%0ACrop%20it%20to%20the%20sign%0ATell%20me%20a%20joke%20about%20cats%0AWhat%20time%20is%20sunset%3F%0AWho%20was%20the%20first%20doctor%20on%20the%20moon%3F
export const MAIN_SESSION_TOPIC = /\b(?:bak(?:e|es|ed|ing)|bread|dough|sourdough|electric\w*|wir(?:e|es|ing)|outlets?|breakers?|circuits?|volt\w*|amps?|amperage|plumb\w*|pipes?|leak\w*|faucets?|drains?|hvac|furnace|thermostat|engine|brakes?|torque|solder\w*|resistors?|safety|osha|contract|lease|tax(?:es)?|legal|medic\w*|dos(?:e|age)|symptoms?|server|logs?|restart|code|coding|projects?|google|docs?|documents?|enhanc\w*|crop\w*|sharpen\w*|blur\w*)\b/iu

// Messages the app builds for the main session (briefing, watch, meeting transcript, compare, council of all heads).
// Matches: "[Briefing data: …]", "[Code: Tip Calc] make it blue", "Council: should I buy it?"; rejects: "[Whispered] what time is it", "Tell me a joke".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cs%2A%28%3F%3A%5C%5B%28%3F%3ABriefing%20data%7CWatch%7CMeeting%20recording%7CCompare%7CCode%5Cb%29%7Ccouncil%5Cb%29&flags=iu&testString=%5BBriefing%20data%3A%20%E2%80%A6%5D%0A%5BCode%3A%20Tip%20Calc%5D%20make%20it%20blue%0ACouncil%3A%20should%20I%20buy%20it%3F%0A%5BWhispered%5D%20what%20time%20is%20it%0ATell%20me%20a%20joke
export const MAIN_SESSION_MESSAGE = /^\s*(?:\[(?:Briefing data|Watch|Meeting recording|Compare|Code\b)|council\b)/iu

// A code project name: letters, digits, space, _ and -, 1–40 characters, no leading space or dot.
// Matches: "Tip Calc", "Spiel_2-b"; rejects: ".hidden", "../etc", " lead".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5Cp%7BL%7D%5Cp%7BN%7D_-%5D%5B%5Cp%7BL%7D%5Cp%7BN%7D%20_-%5D%7B0%2C39%7D%24&flags=u&testString=Tip%20Calc
export const PROJECT_NAME = /^[\p{L}\p{N}_-][\p{L}\p{N} _-]{0,39}$/u

// Folder or file names left out of the copy sent to the phone: build junk and dotfiles (except the project's .balaur.json).
// Matches: ".git", "node_modules", "__pycache__", "target" (Rust builds), ".venv", ".env"; rejects: ".balaur.json", "index.html", "app.js".
// https://regex101.com/?flavor=javascript&regex=%5E%28%3F%3Anode_modules%7C__pycache__%7Ctarget%7C%5C.%28%3F!balaur%5C.json%24%29.%2A%29%24&flags=&testString=node_modules%0Atarget%0A.env%0A.balaur.json%0Aindex.html
export const SKIPPED_CODE_ENTRY = /^(?:node_modules|__pycache__|target|\.(?!balaur\.json$).*)$/

// A condensed conversation's archive file: archive-<from>-<to>[-n].jsonl.gz, times as YYYYMMDDTHHMMSS.
// Matches: "archive-20261214T100000-20261214T100800.jsonl.gz", "archive-20261214T100000-20261214T100800-2.jsonl.gz"; rejects: "../thread.jsonl", "archive-1.jsonl.gz".
// https://regex101.com/?flavor=javascript&regex=%5Earchive-%5Cd%7B8%7DT%5Cd%7B6%7D-%5Cd%7B8%7DT%5Cd%7B6%7D%28%3F%3A-%5Cd%7B1%2C3%7D%29%3F%5C.jsonl%5C.gz%24&flags=&testString=archive-20261214T100000-20261214T100800.jsonl.gz
export const ARCHIVE_NAME = /^archive-\d{8}T\d{6}-\d{8}T\d{6}(?:-\d{1,3})?\.jsonl\.gz$/

// Characters of an ISO time dropped for an archive name. Matches: "-", ":", "." and the milliseconds "123Z" in "2026-12-14T10:00:00.123Z"; rejects: digits and "T".
// https://regex101.com/?flavor=javascript&regex=%5B-%3A%5D%7C%5C.%5Cd%2BZ%24&flags=g&testString=2026-12-14T10%3A00%3A00.123Z
export const ISO_STAMP_DROP = /[-:]|\.\d+Z$/g

// A message from a project's conversation in the Code tab: "[Code: <project>] <text>"; group 1 is the project name.
// Matches: "[Code: Tip Calc] make it blue" (group 1 "Tip Calc"); rejects: "[Code mode] hi", "Code: Tip Calc make it blue".
// https://regex101.com/?flavor=javascript&regex=%5E%5C%5BCode%3A%20%28%5B%5E%5C%5D%5Cn%5D%7B1%2C40%7D%29%5C%5D%20%3F&flags=u&testString=%5BCode%3A%20Tip%20Calc%5D%20make%20it%20blue%0A%5BCode%20mode%5D%20hi
export const CODE_TAB_PREFIX = /^\[Code: ([^\]\n]{1,40})\] ?/u

// A link the phone may open from a reply button: https Google Docs or Drive only.
// Matches: "https://docs.google.com/document/d/1AbC/edit", "https://drive.google.com/file/d/1AbC/view";
// rejects: "http://docs.google.com/document/d/1", "https://docs.google.com.evil.example/x", "https://evil.example.com/docs.google.com/".
// https://regex101.com/?flavor=javascript&regex=%5Ehttps%3A%5C%2F%5C%2F%28%3F%3Adocs%7Cdrive%29%5C.google%5C.com%5C%2F%5B%5E%5Cs%3C%3E%5C%22%27%5C%5C%5D%7B1%2C500%7D%24&flags=&testString=https%3A%2F%2Fdocs.google.com%2Fdocument%2Fd%2F1AbC%2Fedit%0Ahttps%3A%2F%2Fdrive.google.com%2Ffile%2Fd%2F1AbC%2Fview%0Ahttp%3A%2F%2Fdocs.google.com%2Fdocument%2Fd%2F1%0Ahttps%3A%2F%2Fdocs.google.com.evil.example%2Fx%0Ahttps%3A%2F%2Fevil.example.com%2Fdocs.google.com%2F
export const GOOGLE_LINK = /^https:\/\/(?:docs|drive)\.google\.com\/[^\s<>\"'\\]{1,500}$/

// The assistant's name in a reply, to voice it the user's way ("Bay-lore"). Matches: "Balaur", "BALAUR's" (the name part); rejects: "Balaurs".
// https://regex101.com/?flavor=javascript&regex=%5Cbbalaur%5Cb&flags=giu&testString=Hi%2C%20I%20am%20Balaur.%0ABALAUR%27s%20heads%0ABalaurs
export const BALAUR_NAME = /\bbalaur\b/giu

// Text a photo label may carry: letters, digits, spaces and plain punctuation – no "@" (ImageMagick reads "@file"),
// no "%" (its escapes) and no backslash. Matches: "Exit sign – 2nd floor", "Sprint plan (Dec 15)"; rejects: "@/etc/passwd", "%[pixel:p{0,0}]", "C:\temp".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5Cp%7BL%7D%5Cp%7BN%7D%20.%2C%21%3F%27%E2%80%99%3A%3B%28%29%26%23%2B%5C%2F%E2%80%93-%5D%7B1%2C60%7D%24&flags=u&testString=Exit%20sign%20%E2%80%93%202nd%20floor%0ASprint%20plan%20%28Dec%2015%29%0A%40%2Fetc%2Fpasswd%0A%25%5Bpixel%3Ap%7B0%2C0%7D%5D%0AC%3A%5Ctemp
export const LABEL_TEXT = /^[\p{L}\p{N} .,!?'’:;()&#+\/–-]{1,60}$/u

// ImageMagick's answer to identify -format "%w %h %[orientation]": width, height, camera orientation.
// Matches: "1000 800 TopLeft", "4032 3024 RightTop", "640 480 " (no orientation); rejects: "abc def".
// https://regex101.com/?flavor=javascript&regex=%5E%28%5Cd%7B1%2C6%7D%29%20%28%5Cd%7B1%2C6%7D%29%20%3F%28%5BA-Za-z%5D%2A%29%24&flags=&testString=1000%20800%20TopLeft%0A4032%203024%20RightTop%0A640%20480%20%0Aabc%20def
export const IDENTIFY_SIZE = /^(\d{1,6}) (\d{1,6}) ?([A-Za-z]*)$/

// A saved conversation's id: "c-", the day, 8 hex digits. Matches: "c-20261215-0a1b2c3d"; rejects: "../etc", "c-2026-x", "C-20261215-0A1B2C3D".
// https://regex101.com/?flavor=javascript&regex=%5Ec-%5Cd%7B8%7D-%5B0-9a-f%5D%7B8%7D%24&flags=&testString=c-20261215-0a1b2c3d%0A..%2Fetc%0Ac-2026-x%0AC-20261215-0A1B2C3D
export const CONVERSATION_ID = /^c-\d{8}-[0-9a-f]{8}$/

// A turn's id inside a conversation: "p-" (written by the phone) or "s-" (by the PC), then 6–24 lowercase letters/digits.
// Matches: "p-aaa111", "s-mj8k2x-3f9a"; rejects: "../x", "x-abc123", "p-ab".
// https://regex101.com/?flavor=javascript&regex=%5E%5Bps%5D-%5B0-9a-z-%5D%7B6%2C24%7D%24&flags=&testString=p-aaa111%0As-mj8k2x-3f9a%0A..%2Fx%0Ax-abc123%0Ap-ab
export const TURN_ID = /^[ps]-[0-9a-z-]{6,24}$/

// A conversation's title: 1–40 letters (any language), digits, spaces and plain punctuation.
// Matches: "Sourdough Starter Ratios", "Brötchen backen", "Truck Fuse Box – Check"; rejects: "<script>", "a/b".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5Cp%7BL%7D%5Cp%7BN%7D%20%27%E2%80%99%26%2B%5C-%E2%80%93%2C.%3A%21%3F%5D%7B1%2C40%7D%24&flags=u&testString=Sourdough%20Starter%20Ratios%0ABr%C3%B6tchen%20backen%0ATruck%20Fuse%20Box%20%E2%80%93%20Check%0A%3Cscript%3E%0Aa%2Fb
export const CONVERSATION_TITLE = /^[\p{L}\p{N} '’&+\-–,.:!?]{1,40}$/u

// A line that is only a page number (up to 4 digits, optional spaces). Matches: "12", "  204 "; rejects: "12 Main Street", "Chapter 12".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cs*%5Cd%7B1%2C4%7D%5Cs*%24&flags=gm&testString=12%0A%20%20204%20%0A12%20Main%20Street%0AChapter%2012
export const PAGE_NUMBER_LINE = /^\s*\d{1,4}\s*$/

// A page number at the start or end of a header line, so "THE HOBBIT 41" ~ "THE HOBBIT 42". Matches: "41" in "THE HOBBIT 41", "12 " in "12 Chapter One";
// rejects: "3" in "Body text of page 3." (not at the very end), "3" in "Chapter 3 begins".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%2B%5Cs*%7C%5Cs*%5Cd%2B%24&flags=gm&testString=THE%20HOBBIT%2041%0A12%20Chapter%20One%0ABody%20text%20of%20page%203.%0AChapter%203%20begins
export const RUNNING_DIGITS = /^\d+\s*|\s*\d+$/g

// A word broken at the end of a line: a lowercase letter, then "-" at the end. Matches: "exam-"; rejects: "well-known", "-" alone.
// https://regex101.com/?flavor=javascript&regex=%5Cp%7BLl%7D-%24&flags=gmu&testString=exam-%0Awell-known%0A-
export const HYPHEN_BREAK = /\p{Ll}-$/u

// The start of a line that continues a broken word (a lowercase letter). Matches: "ple text"; rejects: "Known", "3 more".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cp%7BLl%7D&flags=gmu&testString=ple%20text%0AKnown%0A3%20more
export const LOWERCASE_START = /^\p{Ll}/u

// A footnote marker: 1–3 digits glued after a lowercase letter (or one closing mark after it), before a space or the end.
// Matches: "12" in "the end.12 Next", "3" in "word3 more"; rejects: "19" in "COVID-19", "12" in "page 12", "12" in "B12".
// https://regex101.com/?flavor=javascript&regex=%28%3F%3C%3D%5Cp%7BLl%7D%5B.%2C%3B%3A%21%3F%22%E2%80%9D%E2%80%99%29%5D%3F%29%5Cd%7B1%2C3%7D%28%3F%3D%5Cs%7C%24%29&flags=gmu&testString=the%20end.12%20Next%0Aword3%20more%0ACOVID-19%20cases%0Apage%2012%0AB12%20vitamin
export const FOOTNOTE_MARKER = /(?<=\p{Ll}[.,;:!?"”’)]?)\d{1,3}(?=\s|$)/gu

// An audiobook id: "b-" + the first 12 hex digits of the PDF's sha256. Matches: "b-abababababab"; rejects: "../x", "b-ABC", "b-abababababab0".
// https://regex101.com/?flavor=javascript&regex=%5Eb-%5B0-9a-f%5D%7B12%7D%24&flags=gm&testString=b-abababababab%0A..%2Fx%0Ab-ABC%0Ab-abababababab0
export const BOOK_ID = /^b-[0-9a-f]{12}$/

// A book (PDF, EPUB, MOBI, AZW/AZW3) in `smbclient -c ls` output: two spaces, the name (may contain spaces), attributes, size, date.
// Matches: "  My Book.pdf    A  1234567  Sun Dec 14 22:10:00 2026", "  Elves 1.mobi   A  535000  Sun Dec 14 22:10:00 2026"; rejects: "  Old Books   D  0  Sun Dec 14 22:00:00 2026", "  notes.txt  A  12  Sun Dec 14 22:00:00 2026".
// https://regex101.com/?flavor=javascript&regex=%5E%20%7B2%7D%28.%2B%3F%5C.%28%3F%3Apdf%7Cepub%7Cmobi%7Cazw3%3F%29%29%5Cs%2B%5BA-Z%5D%2A%5Cs%2B%28%5Cd%2B%29%5Cs%2B%5Cw%7B3%7D%20%5Cw%7B3%7D%20%2B%5Cd%7B1%2C2%7D%20%5Cd%5Cd%3A%5Cd%5Cd%3A%5Cd%5Cd%20%5Cd%7B4%7D%5Cs%2A%24&flags=gmi&testString=%20%20My%20Book.pdf%20%20%20%20A%20%201234567%20%20Sun%20Dec%2014%2022%3A10%3A00%202026%0A%20%20Elves%201.mobi%20%20%20A%20%20535000%20%20Sun%20Dec%2014%2022%3A10%3A00%202026%0A%20%20Old%20Books%20%20%20D%20%200%20%20Sun%20Dec%2014%2022%3A00%3A00%202026%0A%20%20notes.txt%20%20A%20%2012%20%20Sun%20Dec%2014%2022%3A00%3A00%202026
export const SMB_BOOK_LINE = /^ {2}(.+?\.(?:pdf|epub|mobi|azw3?))\s+[A-Z]*\s+(\d+)\s+\w{3} \w{3} +\d{1,2} \d\d:\d\d:\d\d \d{4}\s*$/i

// What smbclient says when the PC can't be reached (off, wrong address, timeout). Matches: "Connection to DESKTOP failed",
// "NT_STATUS_HOST_UNREACHABLE", "NT_STATUS_IO_TIMEOUT", "NT_STATUS_INVALID_PARAMETER" (an unresolved name); rejects: "NT_STATUS_LOGON_FAILURE".
// https://regex101.com/?flavor=javascript&regex=Connection%20to%20.*%20failed%7CNT_STATUS_%28HOST_UNREACHABLE%7CIO_TIMEOUT%7CCONNECTION_REFUSED%7CNETWORK_UNREACHABLE%7CINVALID_PARAMETER%7CBAD_NETWORK_NAME%29%7Ctimed%3F%20out&flags=gmi&testString=Connection%20to%20DESKTOP%20failed%0ANT_STATUS_HOST_UNREACHABLE%0ANT_STATUS_IO_TIMEOUT%0ANT_STATUS_LOGON_FAILURE
export const SMB_UNREACHABLE = /Connection to .* failed|NT_STATUS_(HOST_UNREACHABLE|IO_TIMEOUT|CONNECTION_REFUSED|NETWORK_UNREACHABLE|INVALID_PARAMETER|BAD_NETWORK_NAME)|timed? out/i

// A full ISO time as JavaScript writes it. Matches: "2026-12-15T13:00:00.000Z"; rejects: "2026-12-15", "yesterday".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B4%7D-%5Cd%5Cd-%5Cd%5CdT%5Cd%5Cd%3A%5Cd%5Cd%3A%5Cd%5Cd%28%5C.%5Cd%2B%29%3FZ%24&flags=gm&testString=2026-12-15T13%3A00%3A00.000Z%0A2026-12-15%0Ayesterday
export const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/

// A "Key: value" line of `pdfinfo` output. Matches: "Title:          The Hobbit" (Title, The Hobbit); rejects: "Title:", "no colon here".
// https://regex101.com/?flavor=javascript&regex=%5E%28%5Cw%2B%29%3A%5Cs%2B%28%5CS.*%29%24&flags=gm&testString=Title%3A%20%20%20%20%20%20%20%20%20%20The%20Hobbit%0ATitle%3A%0Ano%20colon%20here
export const PDFINFO_FIELD = /^(\w+):\s+(\S.*)$/

// A book upload's id, chosen by the app: 16 lowercase hex digits. Matches: "0123456789abcdef"; rejects: "../x", "0123456789ABCDEF".
// https://regex101.com/?flavor=javascript&regex=%5E%5B0-9a-f%5D%7B16%7D%24&flags=gm&testString=0123456789abcdef%0A..%2Fx%0A0123456789ABCDEF
export const UPLOAD_ID = /^[0-9a-f]{16}$/

// A part number of an upload. Matches: "0", "12"; rejects: "-1", "1.5", "01x".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B1%2C4%7D%24&flags=gm&testString=0%0A12%0A-1%0A1.5%0A01x
export const UPLOAD_PART = /^\d{1,4}$/

// An HTTP byte range (one range only). Matches: "bytes=0-1" (0, 1), "bytes=4-" (4, ""); rejects: "items=0-1", "bytes=-5", "bytes=0-1,4-5".
// https://regex101.com/?flavor=javascript&regex=%5Ebytes%3D%28%5Cd%2B%29-%28%5Cd*%29%24&flags=gm&testString=bytes%3D0-1%0Abytes%3D4-%0Aitems%3D0-1%0Abytes%3D-5%0Abytes%3D0-1%2C4-5
export const BYTE_RANGE = /^bytes=(\d+)-(\d*)$/

// A chapter's audio file name. Matches: "000.mp3", "042.mp3"; rejects: "../book.json", "1.mp3", "000.mp3.bak".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B3%7D%5C.mp3%24&flags=gm&testString=000.mp3%0A042.mp3%0A..%2Fbook.json%0A1.mp3%0A000.mp3.bak
export const BOOK_AUDIO_FILE = /^\d{3}\.mp3$/

// Characters not allowed in a book's file name (control characters, path separators). Matches: "/" in "a/b.pdf", "\u0000";
// rejects: "My Book (2nd ed.).pdf" (nothing to remove).
// https://regex101.com/?flavor=javascript&regex=%5B%5Cu0000-%5Cu001f%5Cu007f%2F%5C%5C%5D&flags=gu&testString=a%2Fb.pdf%0AMy%20Book%20%282nd%20ed.%29.pdf
export const BOOK_NAME_JUNK = /[\u0000-\u001f\u007f/\\]/gu

// A Claude model name or alias for the book pass (RAYBANCLAUDE_BOOK_MODEL). Matches: "sonnet", "opus", "claude-sonnet-5-5"; rejects: "", "--dangerous", "a b".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z%5D%5Ba-z0-9.-%5D%7B1%2C63%7D%24&flags=gm&testString=sonnet%0Aopus%0Aclaude-sonnet-5-5%0A--dangerous%0Aa%20b
export const MODEL_NAME = /^[a-z][a-z0-9.-]{1,63}$/

// A blank line between paragraphs (spaces allowed on it). Matches: "\n\n", "\n  \n"; rejects: "\n" (a wrapped line).
// https://regex101.com/?flavor=javascript&regex=%5Cn%5Cs*%5Cn&flags=gu&testString=one%0A%0Atwo%0Athree%0A%20%20%0Afour
export const PARAGRAPH_GAP = /\n\s*\n/u

// A book name the books-folder check may fetch: no quote, semicolon, backslash, slash or control character (smbclient's
// -c splits commands on ";" and does not honour quotes there). Matches: "Dune (1965).pdf", "Müller – Roman.epub", "Elves 1.mobi";
// rejects: "a;get x.pdf server.ts;.pdf", "b\".pdf", "notes.txt".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5E%22%3B%5C%5C%2F%5Cu0000-%5Cu001f%5Cu007f%5D%2B%5C.%28%3F%3Apdf%7Cepub%7Cmobi%7Cazw3%3F%29%24&flags=gmiu&testString=Dune%20%281965%29.pdf%0AM%C3%BCller%20%E2%80%93%20Roman.epub%0AElves%201.mobi%0Aa%3Bget%20x.pdf%20server.ts%3B.pdf%0Ab%22.pdf%0Anotes.txt
export const SHARE_BOOK_NAME = /^[^";\\/\u0000-\u001f\u007f]+\.(?:pdf|epub|mobi|azw3?)$/iu

// The page size line of `pdfinfo` output (width and height in points). Matches: "Page size:      612 x 792 pts (letter)"
// (612, 792), "Page size: 595.276 x 841.89 pts (A4)"; rejects: "Pages: 300", "Page size: 612 x 792 in".
// https://regex101.com/?flavor=javascript&regex=%5EPage%20size%3A%5Cs%2B%28%5Cd%2B%28%3F%3A%5C.%5Cd%2B%29%3F%29%20x%20%28%5Cd%2B%28%3F%3A%5C.%5Cd%2B%29%3F%29%20pts&flags=gm&testString=Page%20size%3A%20%20%20%20%20%20612%20x%20792%20pts%20%28letter%29%0APage%20size%3A%20595.276%20x%20841.89%20pts%20%28A4%29%0APages%3A%20300%0APage%20size%3A%20612%20x%20792%20in
export const PDFINFO_PAGE_SIZE = /^Page size:\s+(\d+(?:\.\d+)?) x (\d+(?:\.\d+)?) pts/m

// A book file name: something, then .pdf, .epub, .mobi, .azw or .azw3. Matches: "Dune.pdf", "Elves 1.MOBI", "x.azw3"; rejects: ".pdf", "Dune.docx", "a.pdf.exe".
// https://regex101.com/?flavor=javascript&regex=%5E.%2B%5C.%28pdf%7Cepub%7Cmobi%7Cazw3%3F%29%24&flags=gmi&testString=Dune.pdf%0AElves%201.MOBI%0Ax.azw3%0A.pdf%0ADune.docx%0Aa.pdf.exe
export const BOOK_FILE_NAME = /^.+\.(pdf|epub|mobi|azw3?)$/i

// The extension of a book file name, to strip it. Matches: ".mobi" in "Elves.mobi"; rejects: "notes.txt", "Dune.pdf.exe".
// https://regex101.com/?flavor=javascript&regex=%5C.%28pdf%7Cepub%7Cmobi%7Cazw3%3F%29%24&flags=gmi&testString=Elves.mobi%0Anotes.txt%0ADune.pdf.exe
export const BOOK_FILE_EXT = /\.(pdf|epub|mobi|azw3?)$/i

// A "Title" or "Author(s)" line of Calibre's `ebook-meta` output. Matches: "Title               : Dune" (Title, Dune), "Author(s)  : Frank Herbert"; rejects: "Languages : eng", "Title :".
// https://regex101.com/?flavor=javascript&regex=%5E%28Title%7CAuthor%5C%28s%5C%29%29%5Cs%2A%3A%5Cs%2A%28%5CS.%2A%3F%29%5Cs%2A%24&flags=gm&testString=Title%20%20%20%20%20%20%20%20%20%20%20%20%20%20%20%3A%20Dune%0AAuthor%28s%29%20%20%3A%20Frank%20Herbert%0ALanguages%20%3A%20eng%0ATitle%20%3A
export const EBOOK_META_FIELD = /^(Title|Author\(s\))\s*:\s*(\S.*?)\s*$/gm

// The sort form Calibre adds after authors. Matches: " [Dalton, Michael]" in "Michael Dalton [Dalton, Michael]"; rejects: "Michael Dalton", "[Draft] Notes".
// https://regex101.com/?flavor=javascript&regex=%5Cs%2A%5C%5B%5B%5E%5C%5D%5D%2A%5C%5D%5Cs%2A%24&flags=gm&testString=Michael%20Dalton%20%5BDalton%2C%20Michael%5D%0AMichael%20Dalton%0A%5BDraft%5D%20Notes
export const AUTHOR_SORT = /\s*\[[^\]]*\]\s*$/

// A title before a name, said in full for the voice ("Mr." → "Mister"). Matches: "Mr." in "Mr. Winchester", "Dr." in "Dr. Jones";
// rejects: "Hmmr. Then" (inside a word), "MR. SMITH" (capitals), "Mr.Smith" (no space after).
// https://regex101.com/?flavor=javascript&regex=%5Cb%28Mr%7CMrs%7CMs%7CDr%7CProf%7CCapt%7CLt%7CSgt%7CRev%7CMt%29%5C.%28%3F%3D%5Cs%7C%24%29&flags=gm&testString=Mr.%20Winchester%0ADr.%20Jones%0AHmmr.%20Then%0AMR.%20SMITH%0AMr.Smith
export const TITLE_ABBREVIATION = /\b(Mr|Mrs|Ms|Dr|Prof|Capt|Lt|Sgt|Rev|Mt)\.(?=\s|$)/g

// Jr., Sr. and vs. – said in full; the full stop stays only when a new sentence follows. Matches: "Jr." in "Smith Jr. said",
// "vs." in "elves vs. goblins"; rejects: "Jrs.", "SR. X".
// https://regex101.com/?flavor=javascript&regex=%5Cb%28Jr%7CSr%7Cvs%29%5C.%28%3F%3D%5Cs%7C%24%29&flags=gm&testString=Smith%20Jr.%20said%0Aelves%20vs.%20goblins%0AJrs.%0ASR.%20X
export const SUFFIX_ABBREVIATION = /\b(Jr|Sr|vs)\.(?=\s|$)/g

// A new sentence right after (space, then a capital letter). Matches: " He left"; rejects: " said hi", "He".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cs%2B%5Cp%7BLu%7D&flags=gmu&testString=%20He%20left%0A%20said%20hi%0AHe
export const NEW_SENTENCE_AHEAD = /^\s+\p{Lu}/u

// Everything that is not a letter or digit – to compare a heading line with a chapter title. Matches: "(", ") ", "’" in
// "(Not) Your Land’s"; rejects: "Not", "Land".
// https://regex101.com/?flavor=javascript&regex=%5B%5E%5Cp%7BL%7D%5Cp%7BN%7D%5D%2B&flags=gu&testString=%28Not%29%20Your%20Average%20Adventure%0ALand%E2%80%99s%20End
export const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]+/gu

// A fetch error that means the voice server cannot be reached (PC off, asleep or off the network). Matches:
// "Unable to connect. Is the computer able to access the url?", "connect ECONNREFUSED 192.168.1.85:4123", "The operation timed out.",
// "EHOSTUNREACH"; rejects: "HTTP 422", "Invalid JSON".
// https://regex101.com/?flavor=javascript&regex=Unable%20to%20connect%7CECONNREFUSED%7CECONNRESET%7CEHOSTUNREACH%7CENETUNREACH%7CETIMEDOUT%7Ctimed%20out%7Ctimeout&flags=im&testString=Unable%20to%20connect.%20Is%20the%20computer%20able%20to%20access%20the%20url%3F%0Aconnect%20ECONNREFUSED%20192.168.1.85%3A4123%0AThe%20operation%20timed%20out.%0AEHOSTUNREACH%0AHTTP%20422%0AInvalid%20JSON
export const VOICE_SERVER_UNREACHABLE = /Unable to connect|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|timed out|timeout/i

// Spoken words in a paragraph: a quote in curly or straight double quotes; an unclosed quote runs to the paragraph's end
// (a speech that goes on in the next paragraph). Matches: "“Whoa!”" and "\"Run!\"" in "“Whoa!” he said. \"Run!\"",
// "“And then" at the end of "She said, “And then"; rejects: "it's" (apostrophe), "no quotes here".
// https://regex101.com/?flavor=javascript&regex=%E2%80%9C%5B%5E%E2%80%9D%5D*%28%3F%3A%E2%80%9D%7C%24%29%7C%22%5B%5E%22%5D*%28%3F%3A%22%7C%24%29&flags=g&testString=%E2%80%9CWhoa!%E2%80%9D%20he%20said.%20%22Run!%22%0AShe%20said%2C%20%E2%80%9CAnd%20then%0Ait%27s%20no%20quotes%20here
export const QUOTED_SPEECH = /“[^”]*(?:”|$)|"[^"]*(?:"|$)/g

// Something a voice can say: a letter or digit in any script. Chatterbox fails on a piece without one ("…", "—", "”").
// Matches: "Whoa!", "“No.”", "42", "Ça"; rejects: "…", "—", "”", " . . ."
// https://regex101.com/?flavor=javascript&regex=%5B%5Cp%7BL%7D%5Cp%7BN%7D%5D&flags=u&testString=Whoa!%0A%E2%80%9CNo.%E2%80%9D%0A42%0A%C3%87a%0A%E2%80%A6%0A%E2%80%94%0A%E2%80%9D%0A%20.%20.%20.
export const SPEAKABLE = /[\p{L}\p{N}]/u

// Where a book's reading breaks for a brief beat: the space after "…" or "..." (and a closing quote), when more follows.
// Matches the space in: "I don't… know", "Well... maybe", "“Wait…” he said"; rejects: "Wait...what" (no space), "end…" (nothing after).
// https://regex101.com/?flavor=javascript&regex=%28%3F%3C%3D%28%3F%3A%E2%80%A6%7C%5C.%7B3%7D%29%5B%E2%80%9D%22%E2%80%99%5D%3F%29%5Cs%2B&flags=g&testString=I%20don%27t%E2%80%A6%20know%0AWell...%20maybe%0A%E2%80%9CWait%E2%80%A6%E2%80%9D%20he%20said%0AWait...what%0Aend%E2%80%A6
export const ELLIPSIS_BREAK = /(?<=(?:…|\.{3})[”"’]?)\s+/

// A piece that trails off: it ends in "…" or "..." (maybe inside a closing quote).
// Matches: "I don't…", "Well...", "“Wait…”"; rejects: "Wait.", "…and then", "Done!".
// https://regex101.com/?flavor=javascript&regex=%28%3F%3A%E2%80%A6%7C%5C.%7B3%7D%29%5B%E2%80%9D%22%E2%80%99%5D%3F%24&flags=m&testString=I%20don%27t%E2%80%A6%0AWell...%0A%E2%80%9CWait%E2%80%A6%E2%80%9D%0AWait.%0A%E2%80%A6and%20then%0ADone!
export const TRAILING_ELLIPSIS = /(?:…|\.{3})[”"’]?$/

// Words spelled alike but said two ways, as whole words in any letter case (lib/book-labels.ts HETERONYMS has the two
// sayings). Matches: "tear" in "a tear fell", "Read" in "Read it", "winds" in "the winds"; rejects: "tearful", "bread", "reader".
// https://regex101.com/?flavor=javascript&regex=%5Cb%28%3F%3Aread%7Cleads%3F%7Ctears%3F%7Cwinds%3F%7Clive%7Cclose%7Cwounds%3F%7Cbows%3F%7Crows%3F%7Cdove%7Cminute%7Cbass%7Csows%3F%29%5Cb&flags=gi&testString=a%20tear%20fell%0ARead%20it%0Athe%20winds%0Atearful%0Abread%0Areader
export const HETERONYM = /\b(?:read|leads?|tears?|winds?|live|close|wounds?|bows?|rows?|dove|minute|bass|sows?)\b/gi

// A word as Whisper would hear it: letters or digits, with inner apostrophes. Matches: "Don’t", "go", "she", "I'm", "42",
// "rock", "n", "roll" in "“Don’t go,” she said. I'm 42 rock-n-roll"; rejects: "…", "—", "”".
// https://regex101.com/?flavor=javascript&regex=%5B%5Cp%7BL%7D%5Cp%7BN%7D%5D%2B%28%3F%3A%5B%27%E2%80%99%5D%5B%5Cp%7BL%7D%5Cp%7BN%7D%5D%2B%29%2A&flags=gu&testString=%E2%80%9CDon%E2%80%99t%20go%2C%E2%80%9D%20she%20said.%0AI%27m%2042%0Arock-n-roll%0A%E2%80%A6%20%E2%80%94%20%E2%80%9D
export const WORD_TOKEN = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu

// A sentence ends between two words: a full stop, "!", "?" or "…" in the gap. Matches: ".” ", "! ", "?", "… ";
// rejects: ",” she", ", ", "— ", "”".
// https://regex101.com/?flavor=javascript&regex=%5B.%21%3F%E2%80%A6%5D&flags=&testString=%2C%E2%80%9D%20she%0A.%E2%80%9D%20%0A%21%20%0A%3F%0A%E2%80%A6%20%0A%2C%20%0A%E2%80%94%20%0A%E2%80%9D
export const SENTENCE_END = /[.!?…]/

// A piece of text that closes a sentence: ".", "!", "?" or "…" at its end, maybe followed by closing quotes or brackets
// and spaces. Matches: "Crystal said.", "“Look right here!”", "Is it? "; rejects: "“Chastity restored it,”",
// "she said, turning".
// https://regex101.com/?flavor=javascript&regex=%5B.%21%3F%E2%80%A6%5D%5B%22%E2%80%9D%E2%80%99%27%29%5C%5D%5Cs%5D*%24&flags=m&testString=Crystal%20said.%0A%E2%80%9CLook%20right%20here%21%E2%80%9D%0AIs%20it%3F%20%0A%E2%80%9CChastity%20restored%20it%2C%E2%80%9D%0Ashe%20said%2C%20turning
export const CLOSES_SENTENCE = /[.!?…]["”’')\]\s]*$/

// A retrained OmniVoice model's name (BOOK_OMNIVOICE_MODEL, a folder on the PC): 1–40 lower-case letters, digits and dashes.
// Matches: "lyra-relaxed"; rejects: "../etc", "Lyra Relaxed".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z0-9-%5D%7B1%2C40%7D%24&flags=m&testString=lyra-relaxed%0A..%2Fetc%0ALyra%20Relaxed
export const OMNIVOICE_MODEL_NAME = /^[a-z0-9-]{1,40}$/

// A book character's name as Claude's chapter pass gives it (who speaks a quote): a letter, then up to 39 letters, spaces,
// dots, apostrophes or dashes. Matches: "Matthew", "Mrs. O'Hara-Smith", "Zoë"; rejects: "?" (unsure), "<script>", "".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cp%7BL%7D%5B%5Cp%7BL%7D%20.%27%E2%80%99-%5D%7B0%2C39%7D%24&flags=mu&testString=Matthew%0AMrs.%20O%27Hara-Smith%0AZo%C3%AB%0A%3F%0A%3Cscript%3E%0A
export const CHARACTER_NAME = /^\p{L}[\p{L} .'’-]{0,39}$/u

// A voice bank id (omni-voice-natural's voicebank.json): m or f and two digits. Matches: "m07", "f12";
// rejects: "x7", "m7", "bank-m07".
// https://regex101.com/?flavor=javascript&regex=%5E%5Bmf%5D%5Cd%7B2%7D%24&flags=m&testString=m07%0Af12%0Ax7%0Am7%0Abank-m07
export const BANK_VOICE_ID = /^[mf]\d{2}$/

// The user's note on a bank voice says not to use it. Matches "skip" in "too similar to Lyra - skip", "Skip this one";
// rejects: "skipping rope", "warm, older".
// https://regex101.com/?flavor=javascript&regex=%5Cbskip%5Cb&flags=gim&testString=too%20similar%20to%20Lyra%20-%20skip%0ASkip%20this%20one%0Askipping%20rope%0Awarm%2C%20older
export const SKIP_NOTE = /\bskip\b/i

// A name's sounds as OmniVoice takes them (CMU dictionary phonemes, vowels with a stress digit, one space apart, up to
// 16). Matches: "AE1 G AH0 TH AH0", "D AO1 R IH0 G AH0 N"; rejects: "ae1 g", "AE G", "AR1 G", "[AE1]".
// https://regex101.com/?flavor=javascript&regex=%5E%28%3F%3A%28%3F%3AAA%7CAE%7CAH%7CAO%7CAW%7CAY%7CEH%7CER%7CEY%7CIH%7CIY%7COW%7COY%7CUH%7CUW%29%5B012%5D%7CCH%7CDH%7CHH%7CJH%7CNG%7CSH%7CTH%7CZH%7C%5BBDFGKLMNPRSTVWYZ%5D%29%28%3F%3A%20%28%3F%3A%28%3F%3AAA%7CAE%7CAH%7CAO%7CAW%7CAY%7CEH%7CER%7CEY%7CIH%7CIY%7COW%7COY%7CUH%7CUW%29%5B012%5D%7CCH%7CDH%7CHH%7CJH%7CNG%7CSH%7CTH%7CZH%7C%5BBDFGKLMNPRSTVWYZ%5D%29%29%7B0%2C15%7D%24&flags=m&testString=AE1%20G%20AH0%20TH%20AH0%0AD%20AO1%20R%20IH0%20G%20AH0%20N%0Aae1%20g%0AAE%20G%0AAR1%20G%0A%5BAE1%5D
export const NAME_SOUNDS = /^(?:(?:AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)[012]|CH|DH|HH|JH|NG|SH|TH|ZH|[BDFGKLMNPRSTVWYZ])(?: (?:(?:AA|AE|AH|AO|AW|AY|EH|ER|EY|IH|IY|OW|OY|UH|UW)[012]|CH|DH|HH|JH|NG|SH|TH|ZH|[BDFGKLMNPRSTVWYZ])){0,15}$/

// A capitalised word in book text, with its possessive "'s" if any (group 1). Matches "Agatha's", "Dorrigan’s",
// "Agatha" in "said Agatha."; rejects: "agatha", "AGATHA".
// https://regex101.com/?flavor=javascript&regex=%5Cp%7BLu%7D%5Cp%7BLl%7D%2B%28%3F%3A%5B%27%E2%80%99%5Ds%5Cb%29%3F&flags=gu&testString=Agatha%27s%20book%0ADorrigan%E2%80%99s%0Asaid%20Agatha.%0Aagatha%0AAGATHA
export const NAME_WORD = /\p{Lu}\p{Ll}+(?:['’]s\b)?/gu

// A possessive ending on a name word. Matches "'s" in "Agatha's", "’s" in "Kris’s"; rejects "Agatha".
// https://regex101.com/?flavor=javascript&regex=%5B%27%E2%80%99%5Ds%24&flags=m&testString=Agatha%27s%0AKris%E2%80%99s%0AAgatha
export const POSSESSIVE_END = /['’]s$/

// A phrase break between two words (a pause shorter than a sentence's): a comma, semicolon, colon or dash in the gap.
// Matches ", " in "Well, I", "; ", ": ", "— "; rejects the space in "I think".
// https://regex101.com/?flavor=javascript&regex=%5B%2C%3B%3A%E2%80%94%E2%80%93%5D&flags=&testString=Well%2C%20I%0Aone%3B%20two%0Anote%3A%20this%0Aand%E2%80%94%20then%0AI%20think%20so
export const PHRASE_BREAK = /[,;:—–]/

// An ellipsis between two words: "…" or three full stops. It weighs as much as a comma (the user, 2026-12-24).
// Matches "… " in "I don’t… know", "..." in "Wait...what"; rejects ". " and ", ".
// https://regex101.com/?flavor=javascript&regex=%E2%80%A6%7C%5C.%7B3%7D&flags=&testString=I%20don%E2%80%99t%E2%80%A6%20know%0AWait...what%0AThe%20end.%0AWell%2C%20I
export const ELLIPSIS_GAP = /…|\.{3}/

// A natural break mark between two words ("couch| trying"): where a reader pauses without punctuation. Matches the "|"
// in "couch| trying" and "road| had"; rejects "no bar here". Global: every mark is removed before the voice reads.
// https://regex101.com/?flavor=javascript&regex=%5C%7C&flags=&testString=couch%7C%20trying%0Aroad%7C%20had%0Ano%20bar%20here
export const BREAK_MARK = /\|/g

// Only spaces between two words (no punctuation): " ", "  ", a line break. Rejects ", " and "—".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cs%2B%24&flags=&testString=%20%0A%20%20%0A%2C%20%0A%E2%80%94
export const ONLY_SPACE = /^\s+$/

// A letter at the start – the name "Atlas" must not be the start of a longer word ("Atlases"). Matches: "s", "ä"; rejects: ",", " ".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cp%7BL%7D&flags=u&testString=s%0A%2C%0A%20%0A%C3%A4
export const STARTS_WITH_LETTER = /^\p{L}/u
