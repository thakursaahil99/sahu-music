import 'dart:async';

import 'package:flutter/foundation.dart' hide Category;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../config.dart';
import '../models.dart';
import '../player_widgets.dart';
import '../services/catalogue.dart';
import '../services/music_api.dart';
import '../services/system.dart';
import '../services/updates.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets.dart';
import 'detail_screens.dart';
import 'mixes_screen.dart';
import 'onboarding_auth.dart';
import 'singers.dart';

// ── Shell: bottom navigation + mini player ──────────────────────────
class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({super.key});
  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends ConsumerState<HomeShell> {
  int _tab = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(index: _tab, children: const [HomeScreen(), SearchScreen(), LibraryScreen(), SettingsScreen()]),
      bottomNavigationBar: Column(mainAxisSize: MainAxisSize.min, children: [
        const MiniPlayer(),
        NavigationBar(
          selectedIndex: _tab,
          height: 64,
          onDestinationSelected: (i) => setState(() => _tab = i),
          destinations: const [
            NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home_rounded), label: 'Home'),
            NavigationDestination(icon: Icon(Icons.search_rounded), label: 'Search'),
            NavigationDestination(icon: Icon(Icons.library_music_outlined), selectedIcon: Icon(Icons.library_music_rounded), label: 'Library'),
            NavigationDestination(icon: Icon(Icons.settings_outlined), selectedIcon: Icon(Icons.settings_rounded), label: 'Settings'),
          ],
        ),
      ]),
    );
  }
}

class MiniPlayer extends ConsumerWidget {
  const MiniPlayer({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final track = ref.watch(currentTrackProvider).value;
    if (track == null) return const SizedBox.shrink();
    final playing = ref.watch(playbackStateProvider).value?.playing ?? false;
    final pos = ref.watch(positionProvider).value ?? Duration.zero;
    final dur = ref.watch(durationProvider).value ?? Duration(seconds: track.duration);
    final handler = ref.read(audioHandlerProvider);
    final progress = dur.inMilliseconds > 0 ? (pos.inMilliseconds / dur.inMilliseconds).clamp(0.0, 1.0) : 0.0;

    return Material(
      color: const Color(0xFF0D0D0D),
      child: InkWell(
        onTap: () => Navigator.of(context).push(MaterialPageRoute(fullscreenDialog: true, builder: (_) => const PlayerScreen())),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          LinearProgressIndicator(value: progress, minHeight: 2, color: Brand.red, backgroundColor: Brand.line),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
            child: Row(children: [
              Artwork(track.artwork, size: 44, radius: 8),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(track.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                  Text(track.artist, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.muted, fontSize: 12)),
                  HeartbeatLine(playing: playing, height: 14),
                ]),
              ),
              FavoriteButton(track),
              IconButton(
                tooltip: playing ? 'Pause' : 'Play',
                iconSize: 30,
                icon: Icon(playing ? Icons.pause_rounded : Icons.play_arrow_rounded),
                onPressed: playing ? handler.pause : handler.play,
              ),
              IconButton(tooltip: 'Next', iconSize: 28, icon: const Icon(Icons.skip_next_rounded), onPressed: handler.skipToNext),
            ]),
          ),
        ]),
      ),
    );
  }
}

// ── Home ────────────────────────────────────────────────────────────
/// Fallback when the website's catalogue cannot be reached and none is saved on the phone:
/// the most played full-length Hindi songs from the free sources.
final trendingProvider = FutureProvider<List<Track>>((ref) => ref.watch(musicServiceProvider).hindiHits());
final _categoryRowProvider = FutureProvider.family<List<Track>, String>((ref, slug) async {
  final c = categoryBySlug(slug)!;
  final built = (await ref.watch(catalogueProvider.future)).row(slug);
  if (built.isNotEmpty) return built;
  return ref.watch(musicServiceProvider).categoryTracks(c, limit: 12);
});

void openCategory(BuildContext context, Category c) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CategoryScreen(c)));

/// The four languages as big tiles, as on the website: name, Hindi name, a large letter behind.
class LanguageTiles extends StatelessWidget {
  const LanguageTiles({super.key});
  @override
  Widget build(BuildContext context) => GridView.count(
        crossAxisCount: 2,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        padding: const EdgeInsets.symmetric(horizontal: 16),
        mainAxisSpacing: 10,
        crossAxisSpacing: 10,
        childAspectRatio: 1.9,
        children: [for (final c in categoriesIn(CategoryGroup.language)) _LanguageTile(c)],
      );
}

class _LanguageTile extends StatelessWidget {
  const _LanguageTile(this.c);
  final Category c;
  @override
  Widget build(BuildContext context) {
    final mark = (c.local ?? c.name).characters.take(c.slug == 'english' ? 1 : 2).toString();
    return Material(
      borderRadius: BorderRadius.circular(16),
      clipBehavior: Clip.antiAlias,
      child: Ink(
        decoration: BoxDecoration(
          gradient: LinearGradient(colors: [Color(c.tint.$1).withValues(alpha: 0.55), Color(c.tint.$2), Brand.charcoal], begin: Alignment.topRight, end: Alignment.bottomLeft),
          border: Border.all(color: Colors.white.withValues(alpha: 0.08)),
          borderRadius: BorderRadius.circular(16),
        ),
        child: InkWell(
          onTap: () => openCategory(context, c),
          child: Stack(children: [
            Positioned(
              right: 10,
              top: -4,
              child: Text(mark, style: TextStyle(fontSize: 44, fontWeight: FontWeight.w900, color: Colors.white.withValues(alpha: 0.12))),
            ),
            Padding(
              padding: const EdgeInsets.all(14),
              child: Column(mainAxisAlignment: MainAxisAlignment.end, crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(c.name, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 18)),
                if (c.local != null) Text(c.local!, style: const TextStyle(color: Colors.white60, fontSize: 12)),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Moods or decades as a row of pills with a red dot.
class CategoryChips extends StatelessWidget {
  const CategoryChips(this.items, {super.key});
  final List<Category> items;
  @override
  Widget build(BuildContext context) => SizedBox(
        height: 42,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          itemCount: items.length,
          separatorBuilder: (_, _) => const SizedBox(width: 8),
          itemBuilder: (_, i) {
            final c = items[i];
            return Material(
              color: Brand.charcoal,
              shape: StadiumBorder(side: BorderSide(color: Colors.white.withValues(alpha: 0.1))),
              child: InkWell(
                customBorder: const StadiumBorder(),
                onTap: () => openCategory(context, c),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Container(width: 7, height: 7, decoration: const BoxDecoration(color: Brand.red, shape: BoxShape.circle)),
                    const SizedBox(width: 8),
                    Text(c.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  ]),
                ),
              ),
            );
          },
        ),
      );
}

/// Every category, grouped as on the website (Search › Browse all).
class CategoryGrid extends StatelessWidget {
  const CategoryGrid({super.key});
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const LanguageTiles(),
        const SingersRow(),
        const Label('Mood'),
        CategoryChips([...categoriesIn(CategoryGroup.chart), ...categoriesIn(CategoryGroup.mood)]),
        const Label('Har daur ke gaane'),
        CategoryChips(categoriesIn(CategoryGroup.era).toList()),
        const Label('Live radio'),
        CategoryChips(categoriesIn(CategoryGroup.radio).toList()),
      ]);
}

String _greeting() {
  final h = DateTime.now().hour;
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final catalogue = ref.watch(catalogueProvider);
    final cat = catalogue.value ?? Catalogue.empty;
    final noCatalogue = !catalogue.isLoading && cat.isEmpty;
    final fallback = noCatalogue ? ref.watch(trendingProvider) : null;
    final hits = cat.hits.isNotEmpty ? cat.hits : (cat.row('hindi').isNotEmpty ? cat.row('hindi') : fallback?.value ?? const <Track>[]);
    final recent = ref.watch(libraryProvider.select((l) => l.history)).take(12).toList();
    final demo = ref.watch(demoModeProvider).value ?? false;

    return Scaffold(
      appBar: AppBar(title: const BrandTitle(byline: true), titleSpacing: 16, toolbarHeight: 64),
      body: RefreshIndicator(
        color: Brand.red,
        onRefresh: () async {
          ref.invalidate(catalogueProvider);
          ref.invalidate(trendingProvider);
          await ref.read(catalogueProvider.future).catchError((_) => Catalogue.empty);
        },
        child: ListView(padding: const EdgeInsets.only(bottom: 24), children: [
          if (demo && noCatalogue)
            Container(
              margin: const EdgeInsets.fromLTRB(16, 4, 16, 0),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: Brand.red.withValues(alpha: 0.15), borderRadius: BorderRadius.circular(12)),
              child: const Text('Demo mode: showing original SAHU MUSIC sample audio because the live catalogue is unavailable.',
                  style: TextStyle(color: Brand.redSoft, fontSize: 13)),
            ),
          _Hero(hits: hits),
          if (hits.isNotEmpty) _TopList(hits.take(5).toList()),
          if (catalogue.isLoading && hits.isEmpty) const SizedBox(height: 120, child: Center(child: CircularProgressIndicator(color: Brand.red))),
          if (fallback != null && fallback.hasError)
            ErrorBox(errorText(fallback.error!), onRetry: () {
              ref.invalidate(catalogueProvider);
              ref.invalidate(trendingProvider);
            }),
          const SizedBox(height: 18),
          const LanguageTiles(),
          const SizedBox(height: 14),
          CategoryChips([...categoriesIn(CategoryGroup.mood)]),
          const Label('Har daur ke gaane'),
          CategoryChips(categoriesIn(CategoryGroup.era).toList()),
          const MixesRow(),
          const SingersRow(),
          if (recent.isNotEmpty) ...[const SectionHeader('Recently played'), HorizontalTracks(recent)],
          if (cat.chart.isNotEmpty) ...[
            SectionHeader('Trending in India', onSeeAll: () => openCategory(context, categoryBySlug('bollywood-top')!)),
            HorizontalTracks(cat.chart),
          ],
          for (final c in categoriesIn(CategoryGroup.language)) _CategoryRow(c.slug),
          const AdBanner(),
          for (final c in categoriesIn(CategoryGroup.mood)) _CategoryRow(c.slug),
          for (final c in categoriesIn(CategoryGroup.era)) _CategoryRow(c.slug),
          for (final c in categoriesIn(CategoryGroup.radio)) _CategoryRow(c.slug),
          const _Footer(),
        ]),
      ),
    );
  }
}

class _Hero extends ConsumerWidget {
  const _Hero({required this.hits});
  final List<Track> hits;
  @override
  Widget build(BuildContext context, WidgetRef ref) => Container(
        margin: const EdgeInsets.fromLTRB(16, 4, 16, 0),
        padding: const EdgeInsets.fromLTRB(20, 18, 20, 20),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(24),
          gradient: const RadialGradient(center: Alignment(-0.9, -1), radius: 1.4, colors: [Color(0xFF4A0B0B), Color(0xFF140404), Brand.black]),
          border: Border.all(color: Colors.white.withValues(alpha: 0.08)),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            decoration: BoxDecoration(color: Brand.red.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(99), border: Border.all(color: Brand.red.withValues(alpha: 0.3))),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Container(width: 6, height: 6, decoration: const BoxDecoration(color: Brand.red, shape: BoxShape.circle)),
              const SizedBox(width: 6),
              Text(_greeting().toUpperCase(), style: const TextStyle(color: Brand.redSoft, fontSize: 10, fontWeight: FontWeight.w800, letterSpacing: 2)),
            ]),
          ),
          const SizedBox(height: 14),
          RichText(
            text: const TextSpan(
              style: TextStyle(fontSize: 38, fontWeight: FontWeight.w900, height: 1.02, letterSpacing: -1.2, color: Colors.white),
              children: [
                TextSpan(text: 'Har Gaana,\nEk '),
                TextSpan(text: 'Jagah', style: TextStyle(color: Brand.redSoft)),
                TextSpan(text: '.', style: TextStyle(color: Brand.red)),
              ],
            ),
          ),
          const SizedBox(height: 10),
          const Text('Full songs, start to finish. No subscription, no sign-up — just press play.', style: TextStyle(color: Colors.white70, fontSize: 13, height: 1.4)),
          const SizedBox(height: 16),
          FilledButton.icon(
            onPressed: hits.isEmpty ? null : () => playTracks(ref, hits, 0),
            icon: const Icon(Icons.play_arrow_rounded),
            label: const Text('Play Hindi hits'),
          ),
        ]),
      );
}

/// "TOP HINDI THIS WEEK": numbered, most played first.
class _TopList extends ConsumerWidget {
  const _TopList(this.tracks);
  final List<Track> tracks;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final current = ref.watch(currentTrackProvider).value?.key;
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      padding: const EdgeInsets.fromLTRB(6, 12, 6, 6),
      decoration: BoxDecoration(color: Brand.charcoal, borderRadius: BorderRadius.circular(20), border: Border.all(color: Colors.white.withValues(alpha: 0.07))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Padding(
          padding: EdgeInsets.fromLTRB(12, 0, 12, 6),
          child: Text('TOP HINDI THIS WEEK', style: TextStyle(color: Brand.muted, fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: 2)),
        ),
        for (var i = 0; i < tracks.length; i++)
          InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: () => playTracks(ref, tracks, i),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              child: Row(children: [
                SizedBox(width: 22, child: Text('${i + 1}', style: const TextStyle(color: Brand.muted, fontWeight: FontWeight.w800, fontSize: 15))),
                Artwork(tracks[i].artwork, size: 42, radius: 8),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(tracks[i].title, maxLines: 1, overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14, color: current == tracks[i].key ? Brand.red : Colors.white)),
                    Text(tracks[i].artist, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.muted, fontSize: 12)),
                  ]),
                ),
                Icon(current == tracks[i].key ? Icons.graphic_eq_rounded : Icons.play_circle_fill_rounded, color: current == tracks[i].key ? Brand.red : Colors.white24, size: 28),
              ]),
            ),
          ),
      ]),
    );
  }
}

class _Footer extends StatelessWidget {
  const _Footer();
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(16, 28, 16, 8),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          const CreatorPhoto(size: 26),
          const SizedBox(width: 8),
          RichText(
            text: const TextSpan(style: TextStyle(color: Colors.white60, fontSize: 12, fontWeight: FontWeight.w600), children: [
              TextSpan(text: 'Built by '),
              TextSpan(text: builtBy, style: TextStyle(color: Brand.red, fontWeight: FontWeight.w800)),
            ]),
          ),
        ]),
      );
}

class _CategoryRow extends ConsumerWidget {
  const _CategoryRow(this.slug);
  final String slug;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = categoryBySlug(slug)!;
    final tracks = ref.watch(_categoryRowProvider(slug)).value;
    if (tracks == null || tracks.isEmpty) return const SizedBox.shrink(); // nothing real → show nothing
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      SectionHeader(c.name, subtitle: c.local, onSeeAll: () => openCategory(context, c)),
      HorizontalTracks(tracks.take(20).toList()),
    ]);
  }
}

class _CollectionCard extends StatelessWidget {
  const _CollectionCard(this.c);
  final Collection c;
  @override
  Widget build(BuildContext context) => InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => CollectionScreen(provider: c.provider, id: c.id, title: c.title))),
        child: SizedBox(
          width: 140,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Artwork(c.artwork, size: 140, radius: 14),
            const SizedBox(height: 8),
            Text(c.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14)),
            Text('${c.isAlbum ? 'Album' : 'Playlist'} · ${c.ownerName}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.muted, fontSize: 12)),
          ]),
        ),
      );
}

// ── Search ──────────────────────────────────────────────────────────
class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({super.key});
  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  final _ctrl = TextEditingController();
  Timer? _debounce;
  String _query = '';
  bool _loading = false;
  String? _error;
  List<Track> _tracks = [];
  List<Artist> _artists = [];
  List<Collection> _collections = [];
  int _run = 0;
  int _offset = 0;
  bool _hasMore = false;
  bool _moreLoading = false;

  @override
  void dispose() {
    _debounce?.cancel();
    _ctrl.dispose();
    super.dispose();
  }

  void _onChanged(String raw) {
    _debounce?.cancel();
    _showLocal(raw); // instant: the website's songs on the phone, no network
    // the network search (YouTube's daily quota: 100 units a search) waits for the typing to pause;
    // the songs already on the phone show at once above
    _debounce = Timer(const Duration(milliseconds: 900), () => _search(raw));
  }

  /// Songs from the catalogue on the phone whose name or singer has the words typed, at once.
  void _showLocal(String raw) {
    final q = raw.replaceAll(RegExp(r'[\x00-\x1F\x7F]'), ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
    if (q.length < 2) return;
    final pool = ref.read(catalogueProvider).value?.pool ?? const <Track>[];
    final local = rankSearch(q, searchCatalogue(pool, q));
    if (local.isEmpty) return;
    setState(() {
      _query = q;
      _tracks = local;
      _artists = [];
      _collections = [];
      _loading = false;
      _error = null;
      _hasMore = false;
    });
  }

  Future<void> _search(String raw) async {
    // input validation: strip control characters, collapse whitespace, cap length
    final q = raw.replaceAll(RegExp(r'[\x00-\x1F\x7F]'), ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
    final query = q.length > 80 ? q.substring(0, 80) : q;
    final run = ++_run;
    if (query.length < 2) {
      setState(() {
        _query = '';
        _tracks = [];
        _artists = [];
        _collections = [];
        _error = null;
        _loading = false;
      });
      return;
    }
    // instant: songs from the website's catalogue whose name or singer has the words typed
    final pool = ref.read(catalogueProvider).value?.pool ?? const <Track>[];
    final local = rankSearch(query, searchCatalogue(pool, query));
    setState(() {
      _query = query;
      _tracks = local;
      _artists = [];
      _collections = [];
      _loading = local.isEmpty;
      _error = null;
      _offset = 0;
      _hasMore = false;
      _moreLoading = false;
    });
    final music = ref.read(musicServiceProvider);
    try {
      final remote = await music.searchTracks(query, userSearch: true).catchError((Object e) => local.isEmpty ? throw e : <Track>[]);
      final seen = <String>{};
      final tracks = rankSearch(query, [...local, ...remote].where((t) => seen.add(t.key)).toList());
      final artists = await music.searchArtists(query).catchError((_) => <Artist>[]);
      final collections = await music.searchCollections(query).catchError((_) => <Collection>[]);
      if (run != _run || !mounted) return;
      setState(() {
        _tracks = tracks;
        _artists = artists;
        _collections = collections;
        _loading = false;
        _hasMore = remote.isNotEmpty;
      });
    } catch (e) {
      if (run != _run || !mounted) return;
      setState(() {
        _error = errorText(e);
        _loading = false;
      });
    }
  }

  /// The next songs: asks for the next page (up to three) until at least 20 new songs came back,
  /// because most of a YouTube page can be covers, lyric videos or songs already shown.
  Future<void> _loadMore() async {
    if (_moreLoading || _query.isEmpty) return;
    final run = _run;
    final query = _query;
    setState(() => _moreLoading = true);
    final music = ref.read(musicServiceProvider);
    final seen = _tracks.map((t) => t.key).toSet();
    final fresh = <Track>[];
    var ended = false;
    for (var n = 0; n < 3; n++) {
      _offset += 50;
      List<Track> page;
      try {
        page = await music.searchTracks(query, offset: _offset, userSearch: true);
      } catch (_) {
        ended = true;
        break;
      }
      if (run != _run || !mounted) return;
      if (page.isEmpty) {
        ended = true;
        break;
      }
      fresh.addAll(page.where((t) => seen.add(t.key)));
      if (fresh.length >= 20) break;
    }
    if (run != _run || !mounted) return;
    setState(() {
      _tracks = [..._tracks, ...fresh];
      _hasMore = !ended && fresh.isNotEmpty;
      _moreLoading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Search')),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
          child: TextField(
            controller: _ctrl,
            onChanged: _onChanged,
            onSubmitted: _search,
            maxLength: 80,
            textInputAction: TextInputAction.search,
            decoration: InputDecoration(
              hintText: 'Songs, artists, playlists…',
              counterText: '',
              prefixIcon: const Icon(Icons.search_rounded),
              suffixIcon: _ctrl.text.isEmpty
                  ? null
                  : IconButton(
                      tooltip: 'Clear',
                      icon: const Icon(Icons.close_rounded),
                      onPressed: () {
                        _ctrl.clear();
                        _search('');
                      }),
            ),
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator(color: Brand.red))
              : _error != null
                  ? Center(child: ErrorBox(_error!, onRetry: () => _search(_ctrl.text)))
                  : _query.isEmpty
                      ? ListView(children: const [SectionHeader('Browse all'), CategoryGrid(), SizedBox(height: 24)])
                      : (_tracks.isEmpty && _artists.isEmpty && _collections.isEmpty)
                          ? Center(child: EmptyBox('No results for "$_query"', text: 'Only tracks with confirmed streaming permission are shown.'))
                          : ListView(padding: const EdgeInsets.only(bottom: 24), children: [
                              if (_artists.isNotEmpty) ...[
                                const SectionHeader('Artists'),
                                SizedBox(
                                  height: 150,
                                  child: ListView.separated(
                                    scrollDirection: Axis.horizontal,
                                    padding: const EdgeInsets.symmetric(horizontal: 16),
                                    itemCount: _artists.length,
                                    separatorBuilder: (_, _) => const SizedBox(width: 14),
                                    itemBuilder: (_, i) {
                                      final a = _artists[i];
                                      return InkWell(
                                        borderRadius: BorderRadius.circular(12),
                                        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ArtistScreen(provider: a.provider, id: a.id, name: a.name))),
                                        child: SizedBox(
                                          width: 100,
                                          child: Column(children: [
                                            Artwork(a.image, size: 100, radius: 50),
                                            const SizedBox(height: 8),
                                            Text(a.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                                          ]),
                                        ),
                                      );
                                    },
                                  ),
                                ),
                              ],
                              if (_tracks.isNotEmpty) const SectionHeader('Songs'),
                              for (var i = 0; i < _tracks.length; i++) TrackTile(track: _tracks[i], list: _tracks, index: i),
                              if (_hasMore)
                                Padding(
                                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
                                  child: Center(
                                    child: _moreLoading
                                        ? const SizedBox(width: 28, height: 28, child: CircularProgressIndicator(color: Brand.red, strokeWidth: 3))
                                        : OutlinedButton.icon(onPressed: _loadMore, icon: const Icon(Icons.expand_more_rounded), label: const Text('Load more songs')),
                                  ),
                                ),
                              if (_collections.isNotEmpty) ...[
                                const SectionHeader('Playlists & albums'),
                                SizedBox(
                                  height: 192,
                                  child: ListView.separated(
                                    scrollDirection: Axis.horizontal,
                                    padding: const EdgeInsets.symmetric(horizontal: 16),
                                    itemCount: _collections.length,
                                    separatorBuilder: (_, _) => const SizedBox(width: 14),
                                    itemBuilder: (_, i) => _CollectionCard(_collections[i]),
                                  ),
                                ),
                              ],
                            ]),
        ),
      ]),
    );
  }
}

// ── Library ─────────────────────────────────────────────────────────
class LibraryScreen extends ConsumerWidget {
  const LibraryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lib = ref.watch(libraryProvider);
    final user = ref.watch(authProvider);
    final notifier = ref.read(libraryProvider.notifier);

    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Your Library'),
          bottom: const TabBar(
            indicatorColor: Brand.red,
            labelColor: Brand.red,
            unselectedLabelColor: Colors.white70,
            tabs: [Tab(text: 'Playlists'), Tab(text: 'Favourites'), Tab(text: 'History')],
          ),
        ),
        body: Column(children: [
          if (user == null)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: Brand.red.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12)),
              child: Text(
                AppConfig.backendConfigured
                    ? 'Guest mode: your library is saved on this device. Log in from Settings to sync it.'
                    : 'Guest mode: your library is saved on this device.',
                style: const TextStyle(color: Brand.redSoft, fontSize: 13),
              ),
            ),
          Expanded(
            child: !lib.ready
                ? const Center(child: CircularProgressIndicator(color: Brand.red))
                : TabBarView(children: [
                    // Playlists
                    ListView(padding: const EdgeInsets.only(bottom: 24), children: [
                      ListTile(
                        leading: const CircleAvatar(backgroundColor: Brand.red, child: Icon(Icons.add_rounded, color: Colors.white)),
                        title: const Text('New playlist', style: TextStyle(fontWeight: FontWeight.w700)),
                        onTap: () async {
                          final ctrl = TextEditingController();
                          final name = await showDialog<String>(
                            context: context,
                            builder: (d) => AlertDialog(
                              backgroundColor: Brand.charcoal,
                              title: const Text('New playlist'),
                              content: TextField(controller: ctrl, maxLength: 80, autofocus: true, decoration: const InputDecoration(hintText: 'Playlist name')),
                              actions: [
                                TextButton(onPressed: () => Navigator.pop(d), child: const Text('Cancel')),
                                FilledButton(onPressed: () => Navigator.pop(d, ctrl.text), child: const Text('Create')),
                              ],
                            ),
                          );
                          if (name == null) return;
                          toast(notifier.createPlaylist(name) == null ? 'Enter a playlist name (max 80 characters).' : 'Playlist created');
                        },
                      ),
                      if (lib.playlists.isEmpty) const EmptyBox('No playlists yet', text: 'Create one, then add songs from the ⋮ menu on any track.'),
                      for (final p in lib.playlists)
                        ListTile(
                          leading: Artwork(p.tracks.isEmpty ? null : p.tracks.first.artwork, size: 50, radius: 8),
                          title: Text(p.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w600)),
                          subtitle: Text('${p.tracks.length} songs', style: const TextStyle(color: Brand.muted)),
                          trailing: const Icon(Icons.chevron_right_rounded),
                          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => UserPlaylistScreen(p.id))),
                        ),
                    ]),
                    // Favourites
                    lib.favorites.isEmpty
                        ? const Center(child: EmptyBox('No favourites yet', text: 'Tap the heart on any song to save it here.'))
                        : ListView.builder(
                            padding: const EdgeInsets.only(bottom: 24),
                            itemCount: lib.favorites.length,
                            itemBuilder: (_, i) => TrackTile(track: lib.favorites[i], list: lib.favorites, index: i),
                          ),
                    // History
                    lib.history.isEmpty
                        ? const Center(child: EmptyBox('No listening history', text: 'Songs you play will appear here.'))
                        : ListView.builder(
                            padding: const EdgeInsets.only(bottom: 24),
                            itemCount: lib.history.length + 1,
                            itemBuilder: (_, i) => i == 0
                                ? Align(
                                    alignment: Alignment.centerLeft,
                                    child: Padding(
                                      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                                      child: OutlinedButton.icon(onPressed: notifier.clearHistory, icon: const Icon(Icons.delete_outline_rounded, size: 18), label: const Text('Clear history')),
                                    ),
                                  )
                                : TrackTile(track: lib.history[i - 1], list: lib.history, index: i - 1),
                          ),
                  ]),
          ),
        ]),
      ),
    );
  }
}

// ── Settings ────────────────────────────────────────────────────────
class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(settingsProvider);
    final user = ref.watch(authProvider);
    final notifier = ref.read(settingsProvider.notifier);

    Widget header(String t) => Padding(
          padding: const EdgeInsets.fromLTRB(16, 20, 16, 6),
          child: Text(t.toUpperCase(), style: const TextStyle(color: Brand.red, fontWeight: FontWeight.w800, letterSpacing: 2, fontSize: 12)),
        );

    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(padding: const EdgeInsets.only(bottom: 24), children: [
        header('Account'),
        if (user != null) ...[
          ListTile(leading: const Icon(Icons.person_rounded), title: Text(user.email), subtitle: const Text('Library synced to your account', style: TextStyle(color: Brand.muted))),
          ListTile(leading: const Icon(Icons.logout_rounded), title: const Text('Log out'), onTap: () => ref.read(authProvider.notifier).signOut()),
        ] else if (AppConfig.backendConfigured)
          ListTile(
            leading: const Icon(Icons.login_rounded),
            title: const Text('Log in or sign up'),
            subtitle: const Text('Sync favourites, playlists and history', style: TextStyle(color: Brand.muted)),
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AuthScreen())),
          )
        else
          const ListTile(
            leading: Icon(Icons.info_outline_rounded, color: Brand.red),
            title: Text('Guest mode'),
            subtitle: Text('Accounts are not configured in this build. Build with API_BASE_URL set to your SAHU MUSIC website to enable login (see README).',
                style: TextStyle(color: Brand.muted)),
          ),
        header('Playback'),
        SwitchListTile(
          activeThumbColor: Brand.red,
          title: const Text('Autoplay next song'),
          subtitle: const Text('Keep playing through the queue', style: TextStyle(color: Brand.muted)),
          value: s.autoplayNext,
          onChanged: notifier.setAutoplayNext,
        ),
        if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) const _BackgroundPlayTile(),
        header('Advertising'),
        SwitchListTile(
          activeThumbColor: Brand.red,
          title: const Text('Show ads'),
          subtitle: Text(
            AppConfig.adsEnabled ? 'Banner ads help keep SAHU MUSIC free. They never interrupt playback.' : 'Ads are disabled in this build, so none are shown.',
            style: const TextStyle(color: Brand.muted),
          ),
          value: AppConfig.adsEnabled && s.showAds,
          onChanged: AppConfig.adsEnabled ? notifier.setShowAds : null,
        ),
        header('Library'),
        ListTile(
          leading: const Icon(Icons.history_rounded),
          title: const Text('Clear listening history'),
          onTap: () {
            ref.read(libraryProvider.notifier).clearHistory();
            toast('Listening history cleared');
          },
        ),
        header('About'),
        FutureBuilder(
          future: Updates.info(),
          builder: (_, snap) => ListTile(
            leading: const LogoMark(size: 40),
            title: Text('${Brand.name} ${snap.data?.version ?? ''}'),
            subtitle: const Text(Brand.tagline, style: TextStyle(color: Brand.red)),
          ),
        ),
        ListTile(
          leading: const Icon(Icons.system_update_rounded),
          title: const Text('Check for updates'),
          subtitle: const Text('Get the newest version of the app', style: TextStyle(color: Brand.muted)),
          onTap: Updates.checkNow,
        ),
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 16),
          child: Text(
            'Film songs play in YouTube’s official player; other songs stream from Audius, the Internet Archive and live radio stations through their official free APIs. '
            'Only tracks whose provider confirms streaming permission can be played. Audio is streamed, never stored. '
            'We never scrape Spotify, YouTube or JioSaavn.',
            style: TextStyle(color: Brand.muted, fontSize: 13, height: 1.5),
          ),
        ),
      ]),
    );
  }
}

/// Settings › Playback: whether Android may stop the app in the background. Many phones (Xiaomi,
/// Vivo, Oppo, Realme…) cut music off a few minutes after the screen goes dark unless SAHU MUSIC
/// is left out of battery optimisation. Checks again when the listener comes back from the setting.
class _BackgroundPlayTile extends StatefulWidget {
  const _BackgroundPlayTile();
  @override
  State<_BackgroundPlayTile> createState() => _BackgroundPlayTileState();
}

class _BackgroundPlayTileState extends State<_BackgroundPlayTile> with WidgetsBindingObserver {
  bool? _free;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _check();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _check();
  }

  Future<void> _check() async {
    final free = await SystemBridge.batteryUnrestricted();
    if (mounted) setState(() => _free = free);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final free = _free;
    return ListTile(
      leading: Icon(free == false ? Icons.battery_alert_rounded : Icons.battery_full_rounded, color: free == false ? const Color(0xFFFCA5A5) : Brand.red),
      title: const Text('Keep playing with the screen off'),
      subtitle: Text(
        free == null
            ? 'Checking…'
            : free
                ? 'On. Songs keep playing in the background and with the screen off.'
                : 'Your phone may stop songs in the background to save battery. Tap, find SAHU MUSIC and choose “Don’t optimise” (or “No restrictions”).',
        style: const TextStyle(color: Brand.muted),
      ),
      trailing: const Icon(Icons.chevron_right_rounded),
      onTap: SystemBridge.openBatterySettings,
    );
  }
}
