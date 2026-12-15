import 'package:flutter_dotenv/flutter_dotenv.dart';

class AppConfig {
  static const String productionBaseUrl = 'https://app.barajacoffee.site';

  static String get baseUrl {
    final configuredUrl = dotenv.env['BASE_URL']?.trim() ?? '';
    return configuredUrl.isEmpty ? productionBaseUrl : configuredUrl;
  }
}
