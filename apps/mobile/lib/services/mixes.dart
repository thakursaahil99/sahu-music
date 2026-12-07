import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../models.dart';
import 'catalogue.dart' show languageOf;

/// "Made for you": playlists (mixes) that build themselves from what the listener plays, the way
/// YouTube makes a Mix. The same rules as the website (apps/web/src/lib/mix-logic.ts).
///
///  - Taste: every song played is counted (plays, last played). It outlives the 100-song history.
///  - Mixes: one per language you play, per singer you keep coming back to, per decade, plus
///    "Your Top Songs". Each mixes songs you played with new songs of the same kind from the
///    website's catalogue (no YouTube quota is spent).
///  - A mix is saved. Each time it is rebuilt, new songs go in front and older ones stay, so the
///    playlists keep growing as the listening history does. Everything stays on this phone.

const _tasteKey = 'taste.v1';
const _mixesKey = 'mixes.v1';
const _maxSongs = 300; // songs remembered in the taste
const _maxMix = 60; // songs kept in one mix
const _maxMixes = 12;

class Played {
  Played(this.track, this.n, this.last);
  final Track track;
  final int n;
  final int last;

  Map<String, dynamic> toJson() => {'track': track.toJson(), 'n': n, 'last': last};

  static Played? fromJson(Object? j) {
    if (j is! Map || j['track'] is! Map) return null;
    return Played(Track.fromJson((j['track'] as Map).cast<String, dynamic>()), (j['n'] as num?)?.toInt() ?? 1, (j['last'] as num?)?.toInt() ?? 0);
  }
}

class Mix {
  const Mix({
    required this.id,
    required this.title,
    required this.subtitle,
    required this.kind,
    required this.played,
    required this.tracks,
    this.createdAt = '',
    this.updatedAt = '',
  });

  final String id;
  final String title;
  final String subtitle;

  /// top | language | artist | era
  final String kind;

  /// How many songs in the mix the listener has played.
  final int played;
  final List<Track> tracks;
  final String createdAt;
  final String updatedAt;

  String get kindLabel => const {'top': 'Top', 'language': 'Language', 'artist': 'Singer', 'era': 'Era'}[kind] ?? 'Your';

  Mix copyWith({List<Track>? tracks, String? createdAt, String? updatedAt}) => Mix(
        id: id,
        title: title,
        subtitle: subtitle,
        kind: kind,
        played: played,
        tracks: tracks ?? this.tracks,
        createdAt: createdAt ?? this.createdAt,
        updatedAt: updatedAt ?? this.updatedAt,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'title': title,
        'subtitle': subtitle,
        'kind': kind,
        'played': played,
        'createdAt': createdAt,
        'updatedAt': updatedAt,
        'tracks': tracks.map((t) => t.toJson()).toList(),
      };

  static Mix? fromJson(Object? j) {
    if (j is! Map || j['id'] is! String) return null;
    return Mix(
      id: j['id'] as String,
      title: '${j['title'] ?? 'Mix'}',
      subtitle: '${j['subtitle'] ?? ''}',
      kind: '${j['kind'] ?? 'top'}',
      played: (j['played'] as num?)?.toInt() ?? 0,
      createdAt: '${j['createdAt'] ?? ''}',
      updatedAt: '${j['updatedAt'] ?? ''}',
      tracks: [
        for (final t in (j['tracks'] as List?) ?? const [])
          if (t is Map) Track.fromJson(t.cast<String, dynamic>()),
      ],
    );
  }
}

class SavedMixes {
  const SavedMixes(this.mixes, this.hidden);
  final List<Mix> mixes;
  final List<String> hidden;
}

/// Radio and demo songs say nothing about taste.
bool skipForTaste(Track t) => t.live || t.provider == 'demo';

String _norm(String s) => s.toLowerCase().replaceAll(RegExp(r'[^\p{L}\p{N}]+', unicode: true), ' ').trim();
String _cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);
String _slug(String s) {
  final x = _norm(s).replaceAll(' ', '-');
  return x.length > 40 ? x.substring(0, 40) : x;
}

/// YouTube lists the uploader as the artist: a label or channel is not a singer, so it gets no singer mix.
final _label = RegExp(
  r'\b(t[ -]?series|tips|saregama|zee music|sony music|yrf|think music|lahari|venus|aditya music|music company|records?|entertainment|films?|studios?|official|vevo|digital|series|dmf|music india|music label|bhakti|channel|tv)\b',
  caseSensitive: false,
);
bool _unknownArtist(String a) => a.trim().isEmpty || RegExp(r'^(unknown|various|artist)', caseSensitive: false).hasMatch(a.trim()) || _label.hasMatch(a);
String _decadeLabel(int d) => d < 2000 ? '${d % 100}s' : '${d}s';

// ── storage ──────────────────────────────────────────────────────────
Map<String, Played> loadTaste(SharedPreferences prefs) {
  try {
    final raw = prefs.getString(_tasteKey);
    if (raw == null) return {};
    final songs = ((jsonDecode(raw) as Map)['songs'] as Map?) ?? const {};
    return {
      for (final e in songs.entries) '${e.key}': ?Played.fromJson(e.value),
    };
  } catch (_) {
    return {};
  }
}

void saveTaste(SharedPreferences prefs, Map<String, Played> taste) =>
    prefs.setString(_tasteKey, jsonEncode({'songs': {for (final e in taste.entries) e.key: e.value.toJson()}}));

SavedMixes loadSavedMixes(SharedPreferences prefs) {
  try {
    final raw = prefs.getString(_mixesKey);
    if (raw == null) return const SavedMixes([], []);
    final j = jsonDecode(raw) as Map;
    return SavedMixes(
      [for (final m in (j['mixes'] as List?) ?? const []) ?Mix.fromJson(m)],
      [for (final h in (j['hidden'] as List?) ?? const []) '$h'],
    );
  } catch (_) {
    return const SavedMixes([], []);
  }
}

void saveMixes(SharedPreferences prefs, SavedMixes s) =>
    prefs.setString(_mixesKey, jsonEncode({'mixes': s.mixes.map((m) => m.toJson()).toList(), 'hidden': s.hidden}));

/// Count one play.
void recordPlay(SharedPreferences prefs, Track t) {
  if (skipForTaste(t)) return;
  final taste = loadTaste(prefs);
  final cur = taste[t.key];
  taste[t.key] = Played(t, (cur?.n ?? 0) + 1, DateTime.now().millisecondsSinceEpoch);
  if (taste.length > _maxSongs) {
    // forget the least played, oldest songs first
    final keys = taste.keys.toList()
      ..sort((a, b) {
        final c = taste[a]!.n.compareTo(taste[b]!.n);
        return c != 0 ? c : taste[a]!.last.compareTo(taste[b]!.last);
      });
    for (final k in keys.take(taste.length - _maxSongs).toList()) {
      taste.remove(k);
    }
  }
  saveTaste(prefs, taste);
}

/// Remove a mix for good (it is not made again).
void hideMix(SharedPreferences prefs, String id) {
  final s = loadSavedMixes(prefs);
  saveMixes(prefs, SavedMixes(s.mixes.where((m) => m.id != id).toList(), {...s.hidden, id}.toList()));
}

// ── making mixes ─────────────────────────────────────────────────────
/// Songs on a list, once each (by id and by name).
List<Track> _unique(Iterable<Track> tracks) {
  final keys = <String>{};
  final names = <String>{};
  return [
    for (final t in tracks)
      if (keys.add(t.key) && names.add(_norm(t.title))) t,
  ];
}

/// The listener's songs and new ones: one familiar song, then two new ones, like a radio mix.
List<Track> _weave(List<Track> mine, List<Track> fresh) {
  final out = <Track>[];
  var i = 0, j = 0;
  while (i < mine.length || j < fresh.length) {
    if (i < mine.length) out.add(mine[i++]);
    for (var k = 0; k < 2 && j < fresh.length; k++) {
      out.add(fresh[j++]);
    }
  }
  return out;
}

int _plays(List<Played> list) => list.fold(0, (s, p) => s + p.n);

List<Mix> draftMixes(Map<String, Played> taste, List<Track> pool) {
  final played = taste.values.toList()
    ..sort((a, b) {
      final c = b.n.compareTo(a.n);
      return c != 0 ? c : b.last.compareTo(a.last);
    });
  if (played.length < 3) return const [];
  final playedKeys = played.map((p) => p.track.key).toSet();

  List<Track> fresh(bool Function(Track t) match, int room) {
    final list = _unique(pool.where((t) => !t.live && !playedKeys.contains(t.key) && match(t)))..sort((a, b) => b.playCount.compareTo(a.playCount));
    return list.take(room < 0 ? 0 : room).toList();
  }

  Mix make(String id, String title, String subtitle, String kind, List<Played> mine, bool Function(Track t) match) {
    final own = mine.take(14).map((p) => p.track).toList();
    return Mix(id: id, title: title, subtitle: subtitle, kind: kind, played: mine.length, tracks: _weave(own, fresh(match, 40 - own.length)));
  }

  final out = <Mix>[];
  if (played.length >= 5) {
    out.add(Mix(
      id: 'top',
      title: 'Your Top Songs',
      subtitle: 'The songs you play most',
      kind: 'top',
      played: played.length < 30 ? played.length : 30,
      tracks: played.take(30).map((p) => p.track).toList(),
    ));
  }

  // one mix per language you play
  final byLang = <String, List<Played>>{};
  for (final p in played) {
    (byLang[languageOf(p.track)] ??= []).add(p);
  }
  final langs = byLang.entries.where((e) => e.value.length >= 3).toList()..sort((a, b) => _plays(b.value).compareTo(_plays(a.value)));
  for (final e in langs.take(3)) {
    out.add(make('lang-${e.key}', '${_cap(e.key)} Mix', 'Because you play ${_cap(e.key)} songs', 'language', e.value, (t) => languageOf(t) == e.key));
  }

  // singers you keep coming back to
  final byArtist = <String, (String, List<Played>)>{};
  for (final p in played) {
    if (_unknownArtist(p.track.artist)) continue;
    final k = _norm(p.track.artist);
    final e = byArtist[k] ??= (p.track.artist, <Played>[]);
    e.$2.add(p);
  }
  final artists = byArtist.entries.where((e) => e.value.$2.length >= 2 || _plays(e.value.$2) >= 3).toList()
    ..sort((a, b) => _plays(b.value.$2).compareTo(_plays(a.value.$2)));
  for (final e in artists.take(3)) {
    final name = e.value.$1;
    out.add(make('artist-${_slug(name)}', '$name Mix', 'More of what you play by $name', 'artist', e.value.$2, (t) => _norm(t.artist) == e.key));
  }

  // decades (needs the song's year)
  final byEra = <int, List<Played>>{};
  for (final p in played) {
    final y = p.track.year;
    if (y == null || y < 1930) continue;
    (byEra[y ~/ 10 * 10] ??= []).add(p);
  }
  final eras = byEra.entries.where((e) => e.value.length >= 3).toList()..sort((a, b) => b.value.length.compareTo(a.value.length));
  for (final e in eras.take(2)) {
    final d = e.key;
    out.add(make('era-$d', '${_decadeLabel(d)} Mix', 'Songs from the ${_decadeLabel(d)}', 'era', e.value, (t) => t.year != null && t.year! ~/ 10 * 10 == d));
  }
  return out;
}

/// New drafts into the saved mixes: new songs go in front, older ones stay, so a mix only grows.
List<Mix> mergeMixes(List<Mix> drafts, SavedMixes saved) {
  final now = DateTime.now().toUtc().toIso8601String();
  final hidden = saved.hidden.toSet();
  final built = [
    for (final d in drafts)
      if (!hidden.contains(d.id))
        () {
          final old = saved.mixes.where((m) => m.id == d.id).firstOrNull;
          return d.copyWith(
            tracks: _unique([...d.tracks, ...?old?.tracks]).take(_maxMix).toList(),
            createdAt: old?.createdAt.isNotEmpty == true ? old!.createdAt : now,
            updatedAt: now,
          );
        }(),
  ];
  // mixes made earlier stay even when the history behind them was cleared
  final kept = saved.mixes.where((m) => !hidden.contains(m.id) && !built.any((b) => b.id == m.id));
  return [...built, ...kept].take(_maxMixes).toList();
}
