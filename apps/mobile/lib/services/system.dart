import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Android-only helpers from MainActivity.kt ("sahu/system" channel): picture-in-picture for
/// YouTube songs and the battery setting that lets music keep playing with the screen off.
/// Everywhere else (iOS, web) the calls do nothing and report "not supported".
class SystemBridge {
  SystemBridge._();

  static const _channel = MethodChannel('sahu/system');
  static bool _listening = false;

  /// True while the app is shown as a small floating window.
  static final ValueNotifier<bool> inPip = ValueNotifier(false);

  /// A button in the floating window was pressed: 'previous', 'toggle' or 'next'.
  static void Function(String action)? onPipAction;

  static bool get _android => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  static void _listen() {
    if (_listening) return;
    _listening = true;
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'pipChanged') inPip.value = call.arguments == true;
      if (call.method == 'pipAction' && call.arguments is String) onPipAction?.call(call.arguments as String);
    });
  }

  static Future<T?> _call<T>(String method, [Map<String, Object?>? args]) async {
    if (!_android) return null;
    _listen();
    try {
      return await _channel.invokeMethod<T>(method, args);
    } on PlatformException {
      return null;
    } on MissingPluginException {
      return null;
    }
  }

  /// The phone can show a floating video window (Android 8+, and the maker has not removed it).
  static Future<bool> pipSupported() async => await _call<bool>('pipSupported') ?? false;

  /// [auto]: leaving the app opens the floating window instead of stopping the video.
  /// The rest sets the window's previous / play-pause / next buttons.
  static Future<void> setPip({required bool auto, required bool playing, required bool hasPrev, required bool hasNext}) =>
      _call<void>('setPip', {'auto': auto, 'playing': playing, 'hasPrev': hasPrev, 'hasNext': hasNext});

  /// Open the floating window now.
  static Future<bool> enterPip() async => await _call<bool>('enterPip') ?? false;

  /// Android lets the app keep running in the background (no battery optimisation on it).
  static Future<bool> batteryUnrestricted() async => await _call<bool>('batteryUnrestricted') ?? true;

  /// The phone's battery-optimisation screen, where the listener can exempt SAHU MUSIC.
  static Future<void> openBatterySettings() => _call<void>('openBatterySettings');
}
