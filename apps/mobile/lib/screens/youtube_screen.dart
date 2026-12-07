import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:youtube_player_iframe/youtube_player_iframe.dart';

import '../models.dart';
import '../player_widgets.dart';
import '../services/catalogue.dart';
import '../services/system.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets.dart';

/// Original film songs in YouTube's OFFICIAL embedded player.
///
/// YouTube's terms: the video stays visible while it plays and playback stops when the app
/// leaves the screen, so this is a separate screen (not the background audio service).
/// Background music from other sources is paused while a video plays.
///
/// On Android, leaving the app while a video plays opens a small floating window
/// (picture-in-picture) where the video keeps playing, with previous / play-pause / next
/// buttons, so the listener can use other apps. It pauses when the window is closed or the
/// screen turns off.
class YoutubeScreen extends ConsumerStatefulWidget {
  const YoutubeScreen({super.key, required this.tracks, required this.startIndex});
  final List<Track> tracks;
  final int startIndex;

  @override
  ConsumerState<YoutubeScreen> createState() => _YoutubeScreenState();
}

class _YoutubeScreenState extends ConsumerState<YoutubeScreen> with WidgetsBindingObserver {
  late final YoutubePlayerController _ctrl;
  late int _index;
  /// The songs to play: the list the listener started, then songs like them (website catalogue).
  late final List<Track> _tracks = [...widget.tracks];
  /// Where the songs "like this" start in [_tracks].
  late int _similarFrom = _tracks.length;
  StreamSubscription<YoutubePlayerValue>? _sub;
  StreamSubscription<YoutubeVideoState>? _timeSub;
  Duration _pos = Duration.zero;
  PlayerState _state = PlayerState.unknown;
  String? _error;
  int _failures = 0;
  bool _pipOk = false;
  bool? _pipPlaying;
  int? _pipIndex;

  /// keeps the player (and its web view) alive while the layout switches to and from the floating window
  final _playerKey = GlobalKey();

  Track get _current => _tracks[_index];

  /// Keep a few songs ahead: when the list is about to end, add songs like the one playing.
  void _extend() {
    if (_index < _tracks.length - 3) return;
    final cat = ref.read(catalogueProvider).value;
    if (cat == null) return;
    final more = similarTracks(_current, cat.pool.where((t) => t.video && t.playable).toList(), limit: 12, skip: _tracks);
    if (more.isEmpty) return;
    if (_similarFrom >= _tracks.length) _similarFrom = _tracks.length;
    _tracks.addAll(more);
  }

  Duration get _total {
    final d = _ctrl.metadata.duration;
    return d > Duration.zero ? d : Duration(seconds: _current.duration);
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _index = widget.startIndex.clamp(0, _tracks.length - 1);
    // only one thing plays at a time
    ref.read(audioHandlerProvider).pause();
    _ctrl = YoutubePlayerController.fromVideoId(
      videoId: _current.providerTrackId,
      autoPlay: true,
      params: const YoutubePlayerParams(showFullscreenButton: true, strictRelatedVideos: true, playsInline: true),
    );
    _extend();
    ref.read(catalogueProvider.future).then((_) {
      if (mounted) setState(_extend);
    }, onError: (_) {});
    _timeSub = _ctrl.videoStateStream.listen((v) {
      if (mounted) setState(() => _pos = v.position);
    });
    _sub = _ctrl.listen((v) {
      if (!mounted) return;
      if (v.playerState != _state) {
        setState(() => _state = v.playerState);
        _syncPip();
      }
      if (v.playerState == PlayerState.playing) _failures = 0;
      if (v.playerState == PlayerState.ended) _go(_index + 1);
      if (v.error != YoutubeError.none) {
        final embed = v.error == YoutubeError.notEmbeddable || v.error == YoutubeError.sameAsNotEmbeddable || v.error == YoutubeError.videoNotFound;
        setState(() => _error = embed ? 'The owner of this video does not allow it to play outside YouTube.' : 'This video could not be played.');
        if (++_failures <= 3 && _index + 1 < _tracks.length) _go(_index + 1);
      }
    });
    ref.read(libraryProvider.notifier).addHistory(_current);
    SystemBridge.onPipAction = _onPipAction;
    SystemBridge.pipSupported().then((ok) {
      if (mounted && ok) setState(() => _pipOk = true);
    });
  }

  bool get _playing => _state == PlayerState.playing || _state == PlayerState.buffering;

  /// Tell Android whether leaving the app should open the floating window (only while a video
  /// plays), and which of its buttons to show.
  void _syncPip() {
    final playing = _playing;
    if (playing == _pipPlaying && _index == _pipIndex) return;
    _pipPlaying = playing;
    _pipIndex = _index;
    SystemBridge.setPip(auto: playing, playing: playing, hasPrev: _index > 0, hasNext: _index + 1 < _tracks.length);
  }

  void _onPipAction(String action) {
    if (!mounted) return;
    switch (action) {
      case 'toggle':
        _playing ? _ctrl.pauseVideo() : _ctrl.playVideo();
      case 'previous':
        _go(_index - 1);
      case 'next':
        _go(_index + 1);
    }
  }

  void _go(int i) {
    if (i < 0 || i >= _tracks.length) return;
    setState(() {
      _index = i;
      _error = null;
      _pos = Duration.zero;
      _extend();
    });
    _ctrl.loadVideoById(videoId: _current.providerTrackId);
    ref.read(libraryProvider.notifier).addHistory(_current);
    _syncPip();
  }

  /// YouTube does not allow background playback: pause when the app is no longer on screen.
  /// `inactive` keeps playing: the app is still visible then (the floating window, split screen
  /// with another app in focus, the notification shade pulled down), so the video stays on screen
  /// as YouTube requires. Closing the floating window or turning the screen off pauses it.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.hidden || state == AppLifecycleState.paused || state == AppLifecycleState.detached) {
      _ctrl.pauseVideo();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    if (SystemBridge.onPipAction == _onPipAction) SystemBridge.onPipAction = null;
    SystemBridge.setPip(auto: false, playing: false, hasPrev: false, hasNext: false);
    _sub?.cancel();
    _timeSub?.cancel();
    _ctrl.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<bool>(
      valueListenable: SystemBridge.inPip,
      builder: (context, pip, _) => _page(context, pip),
    );
  }

  /// [pip]: the app is the small floating window, so only the video shows. The tree around the
  /// player stays the same either way, so the video is not reloaded when the window opens or closes.
  Widget _page(BuildContext context, bool pip) {
    final t = _current;
    final playing = _playing;
    return Scaffold(
      backgroundColor: pip ? Colors.black : null,
      appBar: pip ? null : AppBar(
        leading: IconButton(tooltip: 'Close', icon: const Icon(Icons.keyboard_arrow_down_rounded, size: 32), onPressed: () => Navigator.pop(context)),
        centerTitle: true,
        title: Row(mainAxisSize: MainAxisSize.min, children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            decoration: BoxDecoration(color: const Color(0xFFFF0033), borderRadius: BorderRadius.circular(4)),
            child: const Text('YouTube', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Colors.white)),
          ),
          const SizedBox(width: 8),
          const Text('NOW PLAYING', style: TextStyle(fontSize: 12, letterSpacing: 3, color: Brand.red, fontWeight: FontWeight.w800)),
        ]),
        actions: [
          if (_pipOk) IconButton(tooltip: 'Small window', icon: const Icon(Icons.picture_in_picture_alt_rounded), onPressed: SystemBridge.enterPip),
        ],
      ),
      body: SafeArea(
        child: Column(children: [
          // the official player, always visible (16:9, full width)
          KeyedSubtree(key: _playerKey, child: YoutubePlayer(controller: _ctrl, backgroundColor: Colors.black)),
          if (!pip) ...[
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 16, 8, 0),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(t.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                    const SizedBox(height: 2),
                    Text(t.official ? '${t.artist} · official' : t.artist, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.muted)),
                  ]),
                ),
                FavoriteButton(t, size: 26),
              ]),
            ),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 20), child: HeartbeatLine(playing: playing, height: 24)),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 0),
              child: Row(children: [
                Text(formatDuration(_pos), style: const TextStyle(color: Brand.muted, fontSize: 12)),
                const Spacer(),
                Text(formatDuration(_total), style: const TextStyle(color: Brand.muted, fontSize: 12)),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.only(top: 10, bottom: 2),
              child: JogDisk(
                position: _pos,
                total: _total,
                playing: playing,
                artwork: t.artwork,
                size: 84,
                onSeek: (d) {
                  // YouTube does not report the time of a paused video, so show where it was sent
                  setState(() => _pos = d);
                  _ctrl.seekTo(seconds: d.inMilliseconds / 1000, allowSeekAhead: true);
                },
              ),
            ),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              IconButton(tooltip: 'Previous', iconSize: 38, icon: const Icon(Icons.skip_previous_rounded), onPressed: _index > 0 ? () => _go(_index - 1) : null),
              const SizedBox(width: 12),
              SizedBox(
                width: 64,
                height: 64,
                child: FilledButton(
                  style: FilledButton.styleFrom(shape: const CircleBorder(), padding: EdgeInsets.zero),
                  onPressed: () => playing ? _ctrl.pauseVideo() : _ctrl.playVideo(),
                  child: Icon(playing ? Icons.pause_rounded : Icons.play_arrow_rounded, size: 38, semanticLabel: playing ? 'Pause' : 'Play'),
                ),
              ),
              const SizedBox(width: 12),
              IconButton(tooltip: 'Next', iconSize: 38, icon: const Icon(Icons.skip_next_rounded), onPressed: _index + 1 < _tracks.length ? () => _go(_index + 1) : null),
            ]),
            if (_error != null) Padding(padding: const EdgeInsets.symmetric(horizontal: 20), child: Text(_error!, style: const TextStyle(color: Color(0xFFFCA5A5)))),
            const Padding(
              padding: EdgeInsets.fromLTRB(20, 4, 20, 8),
              child: Text('Plays in YouTube’s official player. Leave the app while it plays and it carries on in a small window; it pauses when the screen turns off, as YouTube requires.',
                  textAlign: TextAlign.center, style: TextStyle(color: Brand.muted, fontSize: 11)),
            ),
            const Divider(height: 1),
            Expanded(
              child: ListView.builder(
                itemCount: _tracks.length,
                itemBuilder: (_, i) {
                  final x = _tracks[i];
                  final active = i == _index;
                  final tile = ListTile(
                    leading: Artwork(x.artwork, size: 46, radius: 8),
                    title: Text(x.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w600, color: active ? Brand.red : Colors.white)),
                    subtitle: Text(x.artist, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Brand.muted, fontSize: 12)),
                    trailing: Text(formatDuration(Duration(seconds: x.duration)), style: const TextStyle(color: Brand.muted, fontSize: 12)),
                    onTap: active ? null : () => _go(i),
                  );
                  if (i == 0 && _similarFrom > 0) return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Label('Up next'), tile]);
                  if (i == _similarFrom) return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Label('More like this'), tile]);
                  return tile;
                },
              ),
            ),
          ],
        ]),
      ),
    );
  }
}
