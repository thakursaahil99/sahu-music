import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'models.dart';
import 'services/catalogue.dart';
import 'state/app_state.dart';
import 'theme.dart';
import 'widgets.dart';

/// A heartbeat line that beats while a song plays and lies flat when it stops, as on the website.
class HeartbeatLine extends StatefulWidget {
  const HeartbeatLine({super.key, required this.playing, this.height = 28, this.color = Brand.red});
  final bool playing;
  final double height;
  final Color color;
  @override
  State<HeartbeatLine> createState() => _HeartbeatLineState();
}

class _HeartbeatLineState extends State<HeartbeatLine> with SingleTickerProviderStateMixin {
  late final AnimationController _beat = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));

  @override
  void initState() {
    super.initState();
    if (widget.playing) _beat.repeat();
  }

  @override
  void didUpdateWidget(HeartbeatLine old) {
    super.didUpdateWidget(old);
    if (widget.playing && !_beat.isAnimating) _beat.repeat();
    if (!widget.playing && _beat.isAnimating) _beat.stop();
  }

  @override
  void dispose() {
    _beat.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: SizedBox(
      height: widget.height,
      width: double.infinity,
      child: AnimatedBuilder(
        animation: _beat,
        builder: (_, _) => CustomPaint(painter: _HeartbeatPainter(_beat.value, widget.playing, widget.color)),
      ),
    ),
  );
}

class _HeartbeatPainter extends CustomPainter {
  _HeartbeatPainter(this.t, this.playing, this.color);
  final double t;
  final bool playing;
  final Color color;

  /// One beat (P wave, QRS spike, T wave) as heights over 0..1 of a cycle.
  static double _wave(double x) {
    double bump(double c, double w, double h) => h * exp(-pow((x - c) / w, 2));
    return bump(0.18, 0.035, 0.12) - bump(0.30, 0.012, 0.18) + bump(0.33, 0.014, 1.0) - bump(0.36, 0.012, 0.32) + bump(0.55, 0.05, 0.22);
  }

  @override
  void paint(Canvas canvas, Size size) {
    final mid = size.height * 0.62;
    final amp = size.height * 0.55;
    const cycle = 110.0; // pixels per beat
    final path = Path()..moveTo(0, mid);
    for (var x = 0.0; x <= size.width; x += 1.5) {
      final phase = ((x / cycle) - t) % 1;
      final y = playing ? mid - _wave(phase < 0 ? phase + 1 : phase) * amp : mid;
      path.lineTo(x, y);
    }
    final shader = LinearGradient(colors: [color.withValues(alpha: 0.05), color.withValues(alpha: 0.55), color]).createShader(Offset.zero & size);
    canvas.drawPath(
      path,
      Paint()
        ..shader = shader
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.8
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_HeartbeatPainter old) => old.t != t || old.playing != playing;
}

/// A small DJ record: it spins while the song plays; turn it with a finger to scratch forward or
/// back through the song (one full turn = 8 seconds). "« 10s" / "10s »" sit beside it.
/// Same as the website's scratch disk under the timer.
class JogDisk extends StatefulWidget {
  const JogDisk({
    super.key,
    required this.position,
    required this.total,
    required this.playing,
    required this.onSeek,
    this.artwork,
    this.size = 96,
    this.buttons = true,
  });
  final Duration position;
  final Duration total;
  final bool playing;
  final ValueChanged<Duration> onSeek;
  final String? artwork;
  final double size;
  final bool buttons;

  @override
  State<JogDisk> createState() => _JogDiskState();
}

class _JogDiskState extends State<JogDisk> with SingleTickerProviderStateMixin {
  static const _secondsPerTurn = 8.0;

  /// A record turns at 33⅓ rpm: 200 degrees per second of music.
  static const _degPerSecond = 200.0;

  late final Ticker _ticker = createTicker((_) => setState(() {}));
  Duration _anchorPos = Duration.zero;
  DateTime _anchorAt = DateTime.now();
  double? _scrub; // seconds while the finger turns the record
  double _fingerAngle = 0;
  DateTime _lastSeek = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    _anchor();
    _syncTicker();
  }

  @override
  void didUpdateWidget(JogDisk old) {
    super.didUpdateWidget(old);
    if (old.position != widget.position) _anchor();
    _syncTicker();
  }

  void _anchor() {
    _anchorPos = widget.position;
    _anchorAt = DateTime.now();
  }

  void _syncTicker() {
    final run = widget.playing && _scrub == null && !MediaQuery.of(context).disableAnimations;
    if (run && !_ticker.isActive) _ticker.start();
    if (!run && _ticker.isActive) _ticker.stop();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncTicker();
  }

  @override
  void dispose() {
    _ticker.dispose();
    super.dispose();
  }

  double get _totalS => widget.total.inMilliseconds / 1000;
  double _clamp(double s) => s.clamp(0.0, max(0.0, _totalS - 1));

  double get _shownS {
    if (_scrub != null) return _scrub!;
    final base = _anchorPos.inMilliseconds / 1000;
    return widget.playing ? base + DateTime.now().difference(_anchorAt).inMilliseconds / 1000 : base;
  }

  double _angleAt(Offset local) {
    final c = Offset(widget.size / 2, widget.size / 2);
    return atan2(local.dy - c.dy, local.dx - c.dx) * 180 / pi;
  }

  void _seekTo(double s) => widget.onSeek(Duration(milliseconds: (s * 1000).round()));

  void _jump(double d) => _seekTo(_clamp(widget.position.inMilliseconds / 1000 + d));

  @override
  Widget build(BuildContext context) {
    if (_totalS <= 0) return const SizedBox.shrink();
    final shown = _shownS;
    final angle = ((shown * _degPerSecond) % 360) * pi / 180;
    final s = widget.size;
    final record = Semantics(
      slider: true,
      label: 'Scratch disk: turn to move through the song',
      value: '${formatDuration(Duration(seconds: shown.round()))} of ${formatDuration(widget.total)}',
      increasedValue: formatDuration(Duration(seconds: _clamp(shown + 5).round())),
      decreasedValue: formatDuration(Duration(seconds: _clamp(shown - 5).round())),
      onIncrease: () => _jump(5),
      onDecrease: () => _jump(-5),
      child: GestureDetector(
        onPanStart: (d) {
          _fingerAngle = _angleAt(d.localPosition);
          setState(() => _scrub = widget.position.inMilliseconds / 1000);
          _syncTicker();
        },
        onPanUpdate: (d) {
          // the turn is the short way round from the finger's last angle
          final now = _angleAt(d.localPosition);
          var delta = now - _fingerAngle;
          if (delta > 180) delta -= 360;
          if (delta < -180) delta += 360;
          _fingerAngle = now;
          setState(() => _scrub = _clamp((_scrub ?? 0) + delta / 360 * _secondsPerTurn));
          // you hear where you are while turning (at most ~6 jumps a second)
          final t = DateTime.now();
          if (t.difference(_lastSeek).inMilliseconds > 160) {
            _lastSeek = t;
            _seekTo(_scrub!);
          }
        },
        onPanEnd: (_) {
          if (_scrub != null) _seekTo(_scrub!);
          _anchorPos = Duration(milliseconds: ((_scrub ?? 0) * 1000).round());
          _anchorAt = DateTime.now();
          setState(() => _scrub = null);
          _syncTicker();
        },
        onPanCancel: () {
          setState(() => _scrub = null);
          _syncTicker();
        },
        child: SizedBox(
          width: s,
          height: s,
          child: Stack(
            clipBehavior: Clip.none,
            alignment: Alignment.center,
            children: [
              Container(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: const Color(0xFF0B0B0B),
                  border: Border.all(color: Colors.white.withValues(alpha: 0.15)),
                  boxShadow: const [BoxShadow(color: Colors.black, blurRadius: 20, offset: Offset(0, 8))],
                ),
              ),
              Transform.rotate(
                angle: angle,
                child: SizedBox(
                  width: s,
                  height: s,
                  child: Stack(
                    alignment: Alignment.center,
                    children: [
                      CustomPaint(size: Size(s, s), painter: _GroovesPainter()),
                      // the red marker that shows the record turning
                      Positioned(
                        top: s * 0.05,
                        child: Container(
                          width: 2.5,
                          height: s * 0.14,
                          decoration: BoxDecoration(color: Brand.red, borderRadius: BorderRadius.circular(2)),
                        ),
                      ),
                      ClipOval(
                        child: SizedBox(width: s * 0.44, height: s * 0.44, child: Artwork(widget.artwork, radius: 0)),
                      ),
                      Container(
                        width: 6,
                        height: 6,
                        decoration: const BoxDecoration(color: Colors.white70, shape: BoxShape.circle),
                      ),
                    ],
                  ),
                ),
              ),
              if (_scrub != null)
                Positioned(
                  top: -28,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                    decoration: BoxDecoration(color: Brand.red, borderRadius: BorderRadius.circular(6)),
                    child: Text(
                      formatDuration(Duration(seconds: _scrub!.round())),
                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12, fontFeatures: [FontFeature.tabularFigures()]),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
    if (!widget.buttons) return record;
    Widget button(String text, String label, double d) => Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      child: Material(
        color: Colors.white.withValues(alpha: 0.07),
        shape: StadiumBorder(side: BorderSide(color: Colors.white.withValues(alpha: 0.15))),
        child: InkWell(
          customBorder: const StadiumBorder(),
          onTap: () => _jump(d),
          child: SizedBox(
            width: 62,
            height: 40,
            child: Center(
              child: Text(text, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13)),
            ),
          ),
        ),
      ),
    );
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        button('« 10s', 'Back 10 seconds', -10),
        const SizedBox(width: 20),
        record,
        const SizedBox(width: 20),
        button('10s »', 'Forward 10 seconds', 10),
      ],
    );
  }
}

class _GroovesPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final c = size.center(Offset.zero);
    final r = size.width / 2;
    final p = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.8;
    for (var x = r * 0.26; x < r * 0.97; x += 2.6) {
      p.color = Color.lerp(const Color(0xFF1C1C1C), const Color(0xFF2A2A2A), (x / r) % 1)!;
      canvas.drawCircle(c, x, p);
    }
    // a soft light reflection across the grooves
    canvas.drawArc(
      Rect.fromCircle(center: c, radius: r * 0.8),
      -2.4,
      0.9,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = r * 0.3
        ..color = Colors.white.withValues(alpha: 0.035),
    );
  }

  @override
  bool shouldRepaint(_GroovesPainter old) => false;
}

/// "MORE LIKE THIS": songs from the website's catalogue like [track] (same language first). Tapping
/// one plays it and the songs after it: YouTube songs in YouTube's player, the others in the background.
class MoreLikeThis extends ConsumerWidget {
  const MoreLikeThis(this.track, {super.key, this.limit = 12, this.skip = const [], this.onPlay});
  final Track track;
  final int limit;
  final List<Track> skip;

  /// Instead of the normal play (the YouTube screen plays its own list).
  final void Function(List<Track> list, int index)? onPlay;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cat = ref.watch(catalogueProvider).value;
    if (cat == null || cat.isEmpty) return const SizedBox.shrink();
    final all = similarTracks(track, cat.pool, limit: limit * 2, skip: skip);
    final songs = all.where((t) => !t.video).take(limit ~/ 2).toList();
    final videos = all.where((t) => t.video).take(limit).toList();
    Widget list(String title, List<Track> l) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Label(title),
        for (var i = 0; i < l.length; i++) TrackTile(track: l[i], list: l, index: i, onTap: onPlay == null ? null : () => onPlay!(l, i)),
      ],
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [if (videos.isNotEmpty) list('More like this · YouTube', videos), if (songs.isNotEmpty) list('More like this', songs)],
    );
  }
}
