import 'package:flutter/material.dart';

/// Shared SAHU MUSIC design tokens (same values as the website).
class Brand {
  static const name = 'SAHU MUSIC';
  static const tagline = 'Har Gaana, Ek Jagah.';
  static const black = Color(0xFF000000);
  static const charcoal = Color(0xFF111111);
  static const charcoalLight = Color(0xFF1A1A1A);
  static const line = Color(0xFF262626);
  /// One red on black and white, as on the website (design 20, "Pure Mono").
  static const red = Color(0xFFFF2D2D);
  static const redSoft = Color(0xFFFF7A7A);
  static const redDeep = Color(0xFFC81E1E);
  static const muted = Color(0xFFA3A3A3);
}

ThemeData buildTheme() {
  const scheme = ColorScheme.dark(
    primary: Brand.red,
    onPrimary: Colors.white,
    secondary: Brand.redSoft,
    onSecondary: Colors.white,
    surface: Brand.charcoal,
    onSurface: Colors.white,
    error: Color(0xFFEF4444),
  );
  return ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    colorScheme: scheme,
    scaffoldBackgroundColor: Brand.black,
    splashFactory: InkRipple.splashFactory,
    appBarTheme: const AppBarTheme(
      backgroundColor: Brand.black,
      foregroundColor: Colors.white,
      elevation: 0,
      scrolledUnderElevation: 0,
      titleTextStyle: TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.w800),
    ),
    cardTheme: CardThemeData(
      color: Brand.charcoal,
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Colors.black,
      indicatorColor: Brand.red.withValues(alpha: 0.18),
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: s.contains(WidgetState.selected) ? Brand.red : Colors.white70),
      ),
      iconTheme: WidgetStateProperty.resolveWith(
        (s) => IconThemeData(color: s.contains(WidgetState.selected) ? Brand.red : Colors.white70),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Brand.charcoalLight,
      hintStyle: const TextStyle(color: Brand.muted),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.line)),
      enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.line)),
      focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: const BorderSide(color: Brand.red)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: Brand.red,
        foregroundColor: Colors.white,
        shape: const StadiumBorder(),
        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 14),
        textStyle: const TextStyle(fontWeight: FontWeight.w800),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: Colors.white,
        side: const BorderSide(color: Brand.line),
        shape: const StadiumBorder(),
        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 14),
      ),
    ),
    sliderTheme: const SliderThemeData(
      activeTrackColor: Brand.red,
      inactiveTrackColor: Brand.line,
      thumbColor: Colors.white,
      overlayColor: Color(0x33FF2D2D),
      trackHeight: 3,
    ),
    snackBarTheme: const SnackBarThemeData(
      backgroundColor: Brand.red,
      contentTextStyle: TextStyle(color: Colors.white, fontWeight: FontWeight.w600),
      behavior: SnackBarBehavior.floating,
    ),
    listTileTheme: const ListTileThemeData(iconColor: Colors.white70),
    dividerColor: Brand.line,
  );
}
