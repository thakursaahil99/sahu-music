import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../services/mixes.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets.dart';

/// "Made for you" in the app: the same mixes as the website (services/mixes.dart).

void openMix(BuildContext context, Mix m) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => MixScreen(m.id)));

/// A mix's cover: the first four covers as a mosaic, with the mix's name on top.
class MixCover extends StatelessWidget {
  const MixCover(this.mix, {super.key, this.size = 150});
  final Mix mix;
  final double size;
  @override
  Widget build(BuildContext context) {
    final covers = <String>[];
    for (final t in mix.tracks) {
      final a = t.artwork;
      if (a != null && a.startsWith('http') && !covers.contains(a)) covers.add(a);
      if (covers.length == 4) break;
    }
    final half = size / 2;
    return ClipRRect(
      borderRadius: BorderRadius.circular(16),
      child: SizedBox(
        width: size,
        height: size,
        child: Stack(children: [
          Wrap(children: [
            for (var i = 0; i < 4; i++)
              i < covers.length ? Artwork(covers[i], size: half, radius: 0) : Container(width: half, height: half, color: Brand.charcoalLight),
          ]),
          Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Colors.black.withValues(alpha: 0.05), Colors.black.withValues(alpha: 0.3), Colors.black.withValues(alpha: 0.9)],
                ),
              ),
            ),
          ),
          Positioned(
            left: 10,
            right: 10,
            bottom: 10,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(color: Brand.red, borderRadius: BorderRadius.circular(4)),
                child: Text('${mix.kindLabel} mix'.toUpperCase(), style: const TextStyle(fontSize: 9, fontWeight: FontWeight.w900, letterSpacing: 1.6)),
              ),
              const SizedBox(height: 4),
              Text(mix.title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontWeight: FontWeight.w900, fontSize: size >= 190 ? 22 : 15, height: 1.1)),
            ]),
          ),
        ]),
      ),
    );
  }
}

class MixCard extends ConsumerWidget {
  const MixCard(this.mix, {super.key, this.size = 150});
  final Mix mix;
  final double size;
  @override
  Widget build(BuildContext context, WidgetRef ref) => InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => openMix(context, mix),
        child: SizedBox(
          width: size,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Stack(children: [
              MixCover(mix, size: size),
              Positioned(
                right: 8,
                top: 8,
                child: Material(
                  color: Brand.red,
                  shape: const CircleBorder(),
                  child: IconButton(
                    tooltip: 'Play ${mix.title}',
                    visualDensity: VisualDensity.compact,
                    icon: const Icon(Icons.play_arrow_rounded, size: 22),
                    onPressed: mix.tracks.isEmpty ? null : () => playTracks(ref, mix.tracks, 0),
                  ),
                ),
              ),
            ]),
            const SizedBox(height: 6),
            Text(mix.subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white60, fontSize: 12)),
            Text('${mix.tracks.length} songs', style: const TextStyle(color: Brand.muted, fontSize: 12)),
          ]),
        ),
      );
}

/// Home: the "Made for you" row. Before anything has been played it says how mixes start.
class MixesRow extends ConsumerWidget {
  const MixesRow({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mixes = ref.watch(mixesProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      SectionHeader('Made for you',
          onSeeAll: mixes.isEmpty ? null : () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MixesScreen()))),
      if (mixes.isEmpty)
        const Padding(
          padding: EdgeInsets.symmetric(horizontal: 16),
          child: Text('Play a few songs: SAHU MUSIC makes Hindi, Haryanvi, Pahadi and singer mixes from what you listen to, and they keep growing.',
              style: TextStyle(color: Brand.muted, fontSize: 13, height: 1.4)),
        )
      else
        SizedBox(
          height: 200,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            itemCount: mixes.length,
            separatorBuilder: (_, _) => const SizedBox(width: 14),
            itemBuilder: (_, i) => MixCard(mixes[i]),
          ),
        ),
    ]);
  }
}

/// Every mix.
class MixesScreen extends ConsumerWidget {
  const MixesScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mixes = ref.watch(mixesProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Made for you')),
      body: mixes.isEmpty
          ? const Center(child: EmptyBox('Your mixes start here', text: 'Play a few songs. Mixes are made on this phone from the songs you play.'))
          : LayoutBuilder(builder: (context, box) {
              final size = (box.maxWidth - 16 * 2 - 14) / 2;
              return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 24), children: [
                const Text('Like a YouTube Mix: they build themselves from the songs you play, by language, singer and decade, and keep growing as you listen.',
                    style: TextStyle(color: Brand.muted, fontSize: 13, height: 1.4)),
                const SizedBox(height: 16),
                Wrap(spacing: 14, runSpacing: 16, children: [for (final m in mixes) MixCard(m, size: size)]),
              ]);
            }),
    );
  }
}

/// One mix: its songs, with Play, Shuffle and Remove.
class MixScreen extends ConsumerWidget {
  const MixScreen(this.id, {super.key});
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mix = ref.watch(mixesProvider).where((m) => m.id == id).firstOrNull;
    if (mix == null) {
      return Scaffold(appBar: AppBar(), body: const Center(child: EmptyBox('Mix not found', text: 'It may have been removed.')));
    }
    return Scaffold(
      appBar: AppBar(title: Text(mix.title)),
      body: ListView(padding: const EdgeInsets.only(bottom: 24), children: [
        const SizedBox(height: 8),
        Center(child: MixCover(mix, size: 200)),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
          child: Column(children: [
            const Text('MADE FOR YOU', style: TextStyle(color: Brand.red, fontSize: 11, fontWeight: FontWeight.w900, letterSpacing: 2.4)),
            const SizedBox(height: 4),
            Text('${mix.subtitle} · ${mix.tracks.length} songs', textAlign: TextAlign.center, style: const TextStyle(color: Brand.muted, fontSize: 13)),
            const SizedBox(height: 12),
            Wrap(spacing: 10, runSpacing: 8, alignment: WrapAlignment.center, children: [
              FilledButton.icon(
                onPressed: mix.tracks.isEmpty ? null : () => playTracks(ref, mix.tracks, 0),
                icon: const Icon(Icons.play_arrow_rounded),
                label: const Text('Play'),
              ),
              OutlinedButton.icon(
                onPressed: mix.tracks.length < 2 ? null : () => playTracks(ref, mix.tracks, Random().nextInt(mix.tracks.length)),
                icon: const Icon(Icons.shuffle_rounded),
                label: const Text('Shuffle'),
              ),
              OutlinedButton.icon(
                onPressed: () async {
                  final ok = await showDialog<bool>(
                    context: context,
                    builder: (c) => AlertDialog(
                      title: Text('Remove ${mix.title}?'),
                      content: const Text('It will not be made again.'),
                      actions: [
                        TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Keep')),
                        TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('Remove', style: TextStyle(color: Brand.red))),
                      ],
                    ),
                  );
                  if (ok != true || !context.mounted) return;
                  ref.read(mixesProvider.notifier).remove(mix.id);
                  Navigator.of(context).pop();
                },
                icon: const Icon(Icons.delete_outline_rounded),
                label: const Text('Remove'),
              ),
            ]),
          ]),
        ),
        const SizedBox(height: 10),
        for (var i = 0; i < mix.tracks.length; i++) TrackTile(track: mix.tracks[i], list: mix.tracks, index: i),
      ]),
    );
  }
}
