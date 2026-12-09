import '../models.dart';

/// Same rules as the website (packages/api/src/language.ts and originals.ts):
/// SAHU MUSIC plays English, Hindi, Haryanvi and Pahadi songs only, and only the original songs.

/// Scripts other than Latin and Devanagari (Bengali … Malayalam, Sinhala, Thai, Arabic, Cyrillic, CJK, Hangul).
final _otherScript = RegExp(r'[ঀ-ൿ඀-෿฀-๿؀-ۿЀ-ӿ぀-ヿ一-鿿가-힯]');

const _otherLanguageWords = [
  'bhojpuri', 'punjabi', 'panjabi', 'bhangra', 'tamil', 'telugu', 'kannada', 'malayalam', 'marathi', 'bengali', 'bangla',
  'gujarati', 'garba', 'odia', 'oriya', 'assamese', 'nepali', 'maithili', 'magahi', 'rajasthani', 'marwadi', 'marwari',
  'sindhi', 'kashmiri', 'kollywood', 'tollywood', 'sandalwood', 'mollywood', 'pollywood', 'bihar', 'bihari', 'chhath', 'purvanchal',
];
const _otherLanguageDevanagari = ['भोजपुरी', 'पंजाबी', 'मराठी', 'गुजराती', 'राजस्थानी', 'नेपाली', 'मैथिली', 'बंगाली', 'तमिल', 'तेलुगु', 'मगही'];
const _otherLanguageArtists = [
  'khesari', 'pawan singh', 'nirahua', 'dinesh lal yadav', 'ritesh pandey', 'shilpi raj', 'arvind akela', 'kallu ji', 'neelkamal singh',
  'antra singh priyanka', 'pramod premi', 'samar singh', 'ankush raja', 'gunjan singh', 'akshara singh', 'amrapali dubey', 'tuntun yadav',
  'shivani singh', 'khushi kakkar', 'karan aujla', 'sidhu moose wala', 'sidhu moosewala', 'ap dhillon', 'gurnam bhullar', 'arjan dhillon',
  'babbu maan', 'ammy virk', 'jassa dhillon', 'satinder sartaaj', 'nimrat khaira', 'amrit maan', 'r nait', 'gippy grewal', 'sharry maan',
  'jordan sandhu',
];

const _notOriginal = [
  'ringtone', 'ring tone', 'tone', 'tones', 'bgm', 'background music', 'instrumental', 'karaoke', 'unplugged', 'cover', 'covered by',
  'cover song', 'remix', 'remixed', 'mashup', 'mash up', 'lofi', 'lo fi', 'slowed', 'reverb', 'sped up', 'speed up', 'nightcore',
  '8d', '8d audio', '16d', 'flute', 'piano version', 'guitar version', 'violin', 'saxophone', 'whistle', 'humming', 'status video',
  'whatsapp status', 'shorts', 'dj remix', 'dj mix', 'dholki', 'jhankar', 'female version', 'male version', 'sad version', 'reprise',
  'type beat', 'tutorial', 'lesson', 'chords', 'reaction', 'parody', 'spoof', 'teaser', 'glimpse', 'trailer', 'promo', 'making of',
  'behind the scenes', 'interview', 'dialogue', 'dialogues', 'ringtones', 'extended mix', 'club mix', 'radio edit', 'jukebox', 'nonstop',
  'non stop', 'hits mix', 'mix by', 'mp3', 'mp3 320k', '320k', '128k', '70k', 'audio jukebox',
  'acoustic', 'acapella', 'a cappella', 'rendition', 'tribute', 'cover version', 'unplugged version', 'fan made', 'fanmade', 'ai cover', 'ai song',
  'sitar', 'santoor', 'shehnai', 'harmonium', 'tabla', 'dhun', 'music only', 'only music', 'without lyrics', 'no vocals', 'theme music', 'bgm music',
  'humming version', 'whistle version', 'cinematic version', 'orchestral', 'symphony', 'study music', 'sleep music', 'meditation music', 'relaxing music',
];

String _words(String s) => ' ${s.toLowerCase().replaceAll(RegExp(r'[^\p{L}\p{N}]+', unicode: true), ' ').trim()} ';
final _languageRe = RegExp(' (${_otherLanguageWords.join('|')}) ');
final _originalRe = RegExp(' (${_notOriginal.join('|')}) ');

const _namesWithLanguageWords = ['raju punjabi'];

/// True when the song is in English, Hindi, Haryanvi or Pahadi.
bool isAllowedLanguage(Track t) {
  if (_otherScript.hasMatch(t.title)) return false;
  final raw = '${t.title} ${t.artist} ${t.tags ?? ''} ${t.genre ?? ''}';
  // "Raju Punjabi" sings Haryanvi: his name alone does not make a song Punjabi
  final text = _namesWithLanguageWords.fold(_words(raw), (x, n) => x.replaceAll(' $n ', ' '));
  if (_languageRe.hasMatch(text)) return false;
  if (_otherLanguageDevanagari.any(raw.contains)) return false;
  return !_otherLanguageArtists.any((a) => text.contains(' $a '));
}

/// True for the original song: not a ringtone, instrumental, cover, remix, lo-fi… nor a clip.
bool isOriginalSong(Track t) {
  if (t.live || t.provider == 'demo') return true;
  if (t.duration > 0 && t.duration < 90) return false;
  if (t.duration > 15 * 60) return false;
  return !_originalRe.hasMatch(_words(t.title));
}
