import 'package:flutter_test/flutter_test.dart';
import 'package:sahu_music/models.dart';
import 'package:sahu_music/services/mixes.dart';
import 'package:sahu_music/services/music_api.dart';

Track _t(String id, {String? title, String artist = 'Singer', int plays = 100, int? year, int duration = 240}) => Track(
      provider: 'youtube',
      providerTrackId: id,
      title: title ?? 'Song $id',
      artist: artist,
      streamUrl: 'https://www.youtube.com/watch?v=$id',
      duration: duration,
      playCount: plays,
      year: year,
      video: true,
      rights: const TrackRights(status: 'approved', streamingPermitted: true, commercialUse: Permission.unconfirmed, advertising: Permission.unconfirmed, license: null, basis: 'test'),
    );

Map<String, Played> _taste(List<Track> tracks, {int n = 1}) => {for (var i = 0; i < tracks.length; i++) tracks[i].key: Played(tracks[i], n, 1000 + i)};

void main() {
  Track hary(int i, {int plays = 100}) => _t('h$i', title: 'Dil $i haryanvi', artist: 'Haryanvi Singer $i', plays: plays);

  test('no mix until three songs were played', () {
    expect(draftMixes(_taste([hary(1), hary(2)]), const []), isEmpty);
  });

  test('a language mix and Your Top Songs, one played song then two new ones', () {
    final played = [for (var i = 1; i <= 5; i++) hary(i)];
    final pool = [for (var i = 10; i <= 13; i++) hary(i, plays: 1000 - i)];
    final mixes = draftMixes(_taste(played), pool);
    expect(mixes.map((m) => m.id), containsAll(['top', 'lang-haryanvi']));
    final lang = mixes.firstWhere((m) => m.id == 'lang-haryanvi');
    expect(lang.title, 'Haryanvi Mix');
    expect(lang.tracks.length, 9);
    expect(lang.tracks.first.providerTrackId.startsWith('h'), isTrue);
    expect(lang.tracks.map((t) => t.key).toSet().length, lang.tracks.length);
  });

  test('a label or channel gets no singer mix; a real singer and a decade do', () {
    final labels = [_t('l1', artist: 'T-Series'), _t('l2', artist: 'Tips Official'), _t('l3', artist: 'Saregama Music')];
    expect(draftMixes(_taste(labels, n: 3), const []).where((m) => m.kind == 'artist'), isEmpty);
    final sanu = [for (var i = 1; i <= 3; i++) _t('a$i', title: 'Tum $i', artist: 'Kumar Sanu', year: 1995)];
    final ids = draftMixes(_taste(sanu), const []).map((m) => m.id);
    expect(ids, containsAll(['artist-kumar-sanu', 'era-1990']));
  });

  test('saved mixes grow: new songs in front, old ones kept, never twice, removed ones stay away', () {
    Mix draft(List<String> ids) => Mix(id: 'lang-hindi', title: 'Hindi Mix', subtitle: '', kind: 'language', played: 3, tracks: [for (final i in ids) _t(i)]);
    final old = SavedMixes([draft(['o1', 'b']).copyWith(createdAt: '2026-01-01T00:00:00.000Z')], const []);
    final merged = mergeMixes([draft(['n1', 'b'])], old).single;
    expect(merged.tracks.map((t) => t.providerTrackId), ['n1', 'b', 'o1']);
    expect(merged.createdAt, '2026-01-01T00:00:00.000Z');
    expect(mergeMixes(const [], old).map((m) => m.id), ['lang-hindi']);
    expect(mergeMixes([draft(['n1'])], SavedMixes(old.mixes, const ['lang-hindi'])), isEmpty);
  });

  test('search: titles that start with what was typed come before titles that only contain it', () {
    final found = [
      _t('x1', title: 'Arijit Singh - Tum Hi Ho', plays: 900000000),
      _t('x2', title: 'Meri Aashiqui Ab Tum Hi Ho', plays: 500000000),
      _t('x3', title: 'Tum Hi Ho (Lyrics)', plays: 1000),
      _t('x4', title: 'Tum Hi Aana', plays: 50000000),
    ];
    expect(rankSearch('tum hi', found).take(2).map((t) => t.title).toSet(), {'Tum Hi Aana', 'Tum Hi Ho (Lyrics)'});
    final kesar = [_t('k1', title: 'Teri Kesariya', plays: 9000000), _t('k2', title: 'Kesariya', duration: 30, plays: 99000000), _t('k3', title: 'Kesariya Tera Ishq Hai Piya')];
    expect(rankSearch('kesar', kesar).first.title, 'Kesariya Tera Ishq Hai Piya');
  });
}
