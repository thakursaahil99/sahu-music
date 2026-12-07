import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../config.dart';
import '../models.dart';

/// The website's catalogue (`/catalogue.json`): every category's songs as built with the site.
/// The language, mood and decade rows hold the original songs from YouTube, most viewed first.
/// The app reads the same file, so the app and the website show the same songs, and no YouTube
/// quota is spent on the phone. The last copy is kept on the phone for when there is no internet.
class Catalogue {
  const Catalogue({required this.at, required this.hits, required this.chart, required this.rows});
  final DateTime at;
  final List<Track> hits;
  final List<Track> chart;
  final Map<String, List<Track>> rows;

  static final empty = Catalogue(at: DateTime.fromMillisecondsSinceEpoch(0), hits: const [], chart: const [], rows: const {});

  bool get isEmpty => hits.isEmpty && chart.isEmpty && rows.values.every((r) => r.isEmpty);

  List<Track> row(String slug) => rows[slug] ?? const [];

  /// Every song once (live radio left out), for "More like this" and instant search.
  List<Track> get pool {
    final seen = <String>{};
    return [
      for (final t in [...hits, ...chart, ...rows.values.expand((r) => r)])
        if (!t.live && seen.add(t.key)) t,
    ];
  }

  static List<Track> _list(Object? raw) => [
    for (final e in (raw is List ? raw : const []))
      if (e is Map) Track.fromJson(e.cast<String, dynamic>()),
  ];

  factory Catalogue.fromJson(Map<String, dynamic> j) => Catalogue(
    at: DateTime.fromMillisecondsSinceEpoch((j['at'] as num?)?.toInt() ?? 0),
    hits: _list(j['hits']),
    chart: _list(j['chart']),
    rows: {for (final e in ((j['rows'] as Map?) ?? const {}).entries) '${e.key}': _list(e.value)},
  );

  static const _cacheKey = 'catalogue.v1';

  /// The website's catalogue; the copy on the phone when the site cannot be reached.
  static Future<Catalogue> load(SharedPreferences prefs, {List<Track> Function(Iterable<Track>)? filter}) async {
    Catalogue parse(String body) {
      final c = Catalogue.fromJson(jsonDecode(body) as Map<String, dynamic>);
      if (filter == null) return c;
      return Catalogue(at: c.at, hits: filter(c.hits), chart: filter(c.chart), rows: {for (final e in c.rows.entries) e.key: filter(e.value)});
    }

    try {
      final res = await http.get(Uri.parse('${AppConfig.apiBaseUrl}/catalogue.json')).timeout(const Duration(seconds: 20));
      if (res.statusCode == 200 && res.body.length > 20) {
        final c = parse(utf8.decode(res.bodyBytes));
        if (!c.isEmpty) {
          await prefs.setString(_cacheKey, utf8.decode(res.bodyBytes));
          return c;
        }
      }
    } catch (_) {
      // offline or the site is down: fall back to the last copy
    }
    final cached = prefs.getString(_cacheKey);
    if (cached != null) {
      try {
        return parse(cached);
      } catch (_) {}
    }
    return empty;
  }
}

// ── More like this (same rules as packages/api/src/similar.ts) ──────
String _words(String s) => ' ${s.toLowerCase().replaceAll(RegExp(r'[^\p{L}\p{N}]+', unicode: true), ' ').trim()} ';

final _haryanvi = RegExp(
  r'\b(haryanvi|haryana|हरियाणवी|renuka panwar|masoom sharma|pranjal dahiya|sapna choudhary|ajay hooda|raju punjabi|amanraj gill|khasa aala chahar|sumit goswami|diler kharkiya|ruchika jangid|surender romio|gulzaar chhaniwala|anjali raghav|ndee kundu|mk sharma|vr bros)\b',
  unicode: true,
);
final _pahadi = RegExp(
  r'\b(pahadi|pahari|garhwali|gadwali|kumaoni|kumauni|himachali|nati|jaunsari|dogri|uttarakhandi|uttarakhand|पहाड़ी|गढ़वाली|कुमाऊनी|हिमाचली|narendra singh negi|inder arya|kishan mahipal|gajendra rana|pritam bhartwan|amit saagar|darshan farswan|kamal negi|kumar sanu himachali|thakur das rathi|ajay chauhan|kuldeep sharma|nati king)\b',
  unicode: true,
);
final _devanagari = RegExp(r'[ऀ-ॿ]');
final _hindiHints = RegExp(
  r'\b(hindi|bollywood|filmi|arijit|shreya|kishore|lata|rafi|udit|kumar sanu|alka|sonu nigam|atif|jubin|neha kakkar|badshah|pritam|vishal|shekhar|t series|tseries|zee music|sony music india|tips|saregama|yrf|bhajan|aarti|ghazal|qawwali|sufi|dil|pyar|ishq|tera|teri|mera|meri|tum|hum|sajna|mahi|yaara|jaan|zindagi)\b',
);
final _ascii = RegExp(r'^[\x00-\x7F]*$');

/// hindi | haryanvi | pahadi | english: from what the source says and from the name, singer and tags.
String languageOf(Track t) {
  final text = _words('${t.title} ${t.artist} ${t.album ?? ''} ${t.tags ?? ''}');
  if (_haryanvi.hasMatch(text)) return 'haryanvi';
  if (_pahadi.hasMatch(text)) return 'pahadi';
  final code = (t.language ?? '').toLowerCase().split(RegExp(r'[-_]')).first;
  if (code == 'bgc') return 'haryanvi';
  if (const ['gbm', 'kfy', 'doi', 'dgo', 'him', 'xnr', 'jns', 'mjl'].contains(code)) return 'pahadi';
  if (code == 'hi' || code == 'ur') return 'hindi';
  if (_devanagari.hasMatch('${t.title} ${t.artist}') || _hindiHints.hasMatch(text)) return 'hindi';
  if (code == 'en') return 'english';
  return _ascii.hasMatch(t.title) ? 'english' : 'hindi';
}

const _stop = {
  'the',
  'a',
  'an',
  'of',
  'and',
  'in',
  'on',
  'to',
  'for',
  'ft',
  'feat',
  'official',
  'video',
  'audio',
  'song',
  'songs',
  'full',
  'lyrics',
  'lyrical',
  'new',
  'latest',
  'hd',
  '4k',
  'music',
  'from',
  'movie',
  'film',
  'with',
  'by',
  'version',
  'hindi',
  'haryanvi',
  'pahadi',
  'garhwali',
  'english',
  '2024',
  '2025',
  '2026',
  'ka',
  'ki',
  'ke',
  'se',
  'hai',
  'ho',
  'na',
  'me',
  'mein',
  'tu',
  'ye',
  'wo',
};
List<String> _keyWords(String s) => _words(s).trim().split(' ').where((w) => w.length > 2 && !_stop.contains(w)).toList();
bool _sameSong(Track a, Track b) => a.key == b.key || _words(a.title).trim() == _words(b.title).trim();

/// Up to [limit] songs from [pool] most like [current], best first: same language, then the same
/// singer, then shared words in the name, then the most played. Never [current] itself or [skip].
List<Track> similarTracks(Track current, List<Track> pool, {int limit = 30, List<Track> skip = const []}) {
  final lang = languageOf(current);
  final artist = _words(current.artist).trim();
  final titleWords = _keyWords(current.title).toSet();
  final seen = <String>{};
  final scored = <(Track, double)>[];
  for (final t in pool) {
    if (t.live || !seen.add(t.key) || _sameSong(t, current) || skip.any((x) => _sameSong(x, t))) continue;
    var s = 0.0;
    if (languageOf(t) == lang) s += 100;
    if (artist.isNotEmpty && _words(t.artist).trim() == artist) s += 40;
    for (final w in _keyWords(t.title)) {
      if (titleWords.contains(w)) s += 8;
    }
    if (t.video == current.video) s += 5;
    s += min(25.0, log(t.playCount + 1) / ln10 * 3);
    scored.add((t, s));
  }
  // a different language only fills in when there are not enough songs in this one
  final same = scored.where((x) => x.$2 >= 100).toList();
  final list = same.length >= min(limit, 8) ? same : scored;
  list.sort((a, b) => b.$2.compareTo(a.$2));
  return list.take(limit).map((x) => x.$1).toList();
}

/// Instant search in the catalogue (no network): songs whose name or singer has every word typed.
List<Track> searchCatalogue(List<Track> pool, String query, {int limit = 20}) {
  final q = _words(query).trim().split(' ').where((w) => w.length > 1).toList();
  if (q.isEmpty) return const [];
  return pool
      .where((t) {
        final text = _words('${t.title} ${t.artist} ${t.tags ?? ''}');
        return q.every((w) => text.contains(' $w'));
      })
      .take(limit)
      .toList();
}
