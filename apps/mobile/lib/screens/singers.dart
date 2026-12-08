import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models.dart';
import '../services/catalogue.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets.dart';
import 'main_screens.dart' show openCategory;

const _tabs = [('hindi', 'Hindi'), ('haryanvi', 'Haryanvi'), ('pahadi', 'Pahadi'), ('english', 'English')];

/// Singers by language, as on the website: round photo, name, and a page with their songs.
/// A singer shows once the website's catalogue has their songs (YouTube's daily limit can leave
/// one out of a build until the next one).
class SingersRow extends ConsumerStatefulWidget {
  const SingersRow({super.key});
  @override
  ConsumerState<SingersRow> createState() => _SingersRowState();
}

class _SingersRowState extends ConsumerState<SingersRow> {
  String _lang = 'hindi';

  @override
  Widget build(BuildContext context) {
    final cat = ref.watch(catalogueProvider).value ?? Catalogue.empty;
    final singers = categoriesIn(CategoryGroup.singer).where((s) => cat.row(s.slug).isNotEmpty).toList();
    final tabs = _tabs.where((t) => singers.any((s) => s.language == t.$1)).toList();
    if (tabs.isEmpty) return const SizedBox.shrink();
    final lang = tabs.any((t) => t.$1 == _lang) ? _lang : tabs.first.$1;
    final list = singers.where((s) => s.language == lang).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const SectionHeader('Singers'),
      SizedBox(
        height: 38,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          itemCount: tabs.length,
          separatorBuilder: (_, _) => const SizedBox(width: 8),
          itemBuilder: (_, i) {
            final (code, name) = tabs[i];
            final on = code == lang;
            return ChoiceChip(
              label: Text(name),
              selected: on,
              showCheckmark: false,
              onSelected: (_) => setState(() => _lang = code),
              selectedColor: Brand.red,
              backgroundColor: Brand.charcoal,
              labelStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: on ? Colors.white : Colors.white70),
              shape: StadiumBorder(side: BorderSide(color: Colors.white.withValues(alpha: on ? 0 : 0.1))),
            );
          },
        ),
      ),
      const SizedBox(height: 12),
      SizedBox(
        height: 140,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          itemCount: list.length,
          separatorBuilder: (_, _) => const SizedBox(width: 14),
          itemBuilder: (_, i) => _SingerCard(list[i], photo: _photo(cat.row(list[i].slug))),
        ),
      ),
    ]);
  }

  /// A cover of one of their songs (the website uses the same).
  static String? _photo(List<Track> songs) => songs.map((t) => t.artworkLarge ?? t.artwork).firstWhere((u) => u != null && u.startsWith('https://'), orElse: () => null);
}

class _SingerCard extends StatelessWidget {
  const _SingerCard(this.singer, {this.photo});
  final Category singer;
  final String? photo;
  @override
  Widget build(BuildContext context) => InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => openCategory(context, singer),
        child: SizedBox(
          width: 96,
          child: Column(children: [
            Container(
              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Brand.red.withValues(alpha: 0.6), width: 2)),
              padding: const EdgeInsets.all(2),
              child: ClipOval(child: SizedBox(width: 84, height: 84, child: Artwork(photo, size: 84, radius: 0))),
            ),
            const SizedBox(height: 8),
            Text(singer.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
            if (singer.local != null) Text(singer.local!, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.muted, fontSize: 11)),
          ]),
        ),
      );
}
