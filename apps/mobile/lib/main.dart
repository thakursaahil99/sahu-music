import 'package:audio_service/audio_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:google_mobile_ads/google_mobile_ads.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'config.dart';
import 'models.dart';
import 'screens/onboarding_auth.dart';
import 'services/audio_handler.dart';
import 'services/catalogue.dart';
import 'state/app_state.dart';
import 'theme.dart';
import 'widgets.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(SystemUiOverlayStyle.light.copyWith(systemNavigationBarColor: Colors.black));

  final prefs = await SharedPreferences.getInstance();

  // Background playback, media notification and lock-screen controls.
  final handler = await AudioService.init(
    builder: SahuAudioHandler.new,
    config: const AudioServiceConfig(
      androidNotificationChannelId: 'com.sahumusic.sahu_music.playback',
      androidNotificationChannelName: 'SAHU MUSIC playback',
      androidNotificationOngoing: true,
      androidStopForegroundOnPause: true,
    ),
  );

  // Optional ads: only initialised when enabled at build time. Never required.
  if (AppConfig.adsEnabled) {
    MobileAds.instance.initialize().then((_) {}, onError: (_) {});
  }

  final container = ProviderContainer(overrides: [
    prefsProvider.overrideWithValue(prefs),
    audioHandlerProvider.overrideWithValue(handler),
  ]);

  final music = container.read(musicServiceProvider);
  handler
    ..canPlay = ((t) => music.isPlayable(t) && !t.video) // videos play in YouTube's own player screen
    ..onError = ((m) => toast(m, error: true))
    ..onTrackStarted = ((t) => container.read(libraryProvider.notifier).addHistory(t))
    // when the queue ends, keep playing songs like the last one (website catalogue)
    ..moreLikeThis = ((t, queue) {
      final c = container.read(catalogueProvider).value;
      return c == null ? const <Track>[] : similarTracks(t, c.pool, limit: 20, skip: queue);
    });
  loadCatalogueRules(music);
  container.read(catalogueProvider.future).ignore();

  runApp(UncontrolledProviderScope(container: container, child: const SahuMusicApp()));
}

class SahuMusicApp extends StatelessWidget {
  const SahuMusicApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'SAHU MUSIC',
        debugShowCheckedModeBanner: false,
        scaffoldMessengerKey: messengerKey,
        navigatorKey: navigatorKey,
        theme: buildTheme(),
        home: const RootGate(),
      );
}
