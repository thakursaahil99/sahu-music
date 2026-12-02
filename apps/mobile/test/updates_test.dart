import 'package:flutter_test/flutter_test.dart';
import 'package:sahu_music/services/updates.dart';

void main() {
  const site = {
    'android': {'version': '1.0.2', 'build': 3, 'url': 'https://sahu-music.vercel.app/download/', 'notes': 'Faster search'},
  };

  test('a newer build on the website is offered', () {
    final u = parseUpdate(site, 2);
    expect(u?.version, '1.0.2');
    expect(u?.url, 'https://sahu-music.vercel.app/download/');
    expect(u?.notes, 'Faster search');
  });

  test('the same or an older build is not offered', () {
    expect(parseUpdate(site, 3), isNull);
    expect(parseUpdate(site, 9), isNull);
  });

  test('split-per-abi version codes (arm64 = 2000 + build) compare by build', () {
    const arm64Site = {
      'android': {'version': '1.2.0', 'build': 2003, 'url': 'https://a.example/'},
    };
    expect(parseUpdate(arm64Site, 2001)?.version, '1.2.0'); // 1.0.0 arm64 install
    expect(parseUpdate(arm64Site, 2), isNotNull);
    expect(parseUpdate(arm64Site, 2003), isNull);
    expect(parseUpdate(arm64Site, 1003), isNull); // same build, 32-bit APK
    expect(parseUpdate(site, 2002), isNotNull); // website says 3, phone says 2002
    expect(parseUpdate(site, 2003), isNull);
  });

  test('broken or unsafe data is ignored', () {
    expect(parseUpdate({}, 1), isNull);
    expect(parseUpdate({'android': 'x'}, 1), isNull);
    expect(parseUpdate({'android': {'build': 5, 'url': 'http://insecure.example/app.apk'}}, 1), isNull);
    expect(parseUpdate({'android': {'build': '7', 'url': 'https://a.example/'}}, 1)?.build, 7);
  });
}
