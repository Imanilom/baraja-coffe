import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;

const _defaultApiBaseUrl = 'https://bcc4-36-83-134-204.ngrok-free.app/api';

class BackendApi {
  static const _configuredBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: _defaultApiBaseUrl,
  );

  static String get _apiBaseUrl {
    final baseUrl = _configuredBaseUrl.replaceAll(RegExp(r'/+$'), '');
    return baseUrl.endsWith('/api') ? baseUrl : '$baseUrl/api';
  }

  static String get serverBaseUrl => _apiBaseUrl;

  static Uri _uri(String path) {
    return Uri.parse('$_apiBaseUrl/${path.replaceFirst(RegExp(r'^/+'), '')}');
  }

  static Map<String, String> _headers({String? token}) {
    return {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
  }

  static Future<dynamic> _request(
    Future<http.Response> Function() send,
  ) async {
    final response = await send().timeout(const Duration(seconds: 25));
    dynamic body;
    try {
      body = jsonDecode(response.body);
    } on FormatException {
      throw BackendApiException(
        'Respons server tidak valid (HTTP ${response.statusCode}).',
      );
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      final message = body is Map<String, dynamic>
          ? body['message'] ?? body['error']
          : null;
      throw BackendApiException(
        message is String && message.isNotEmpty
            ? message
            : 'Permintaan gagal (HTTP ${response.statusCode}).',
      );
    }

    if (body is Map<String, dynamic> && body['success'] == false) {
      final message = body['message'];
      throw BackendApiException(
        message is String ? message : 'Server menolak permintaan.',
      );
    }
    return body;
  }

  static Future<List<StoreOutlet>> getOutlets() async {
    final response = await _request(
      () => http
          .get(_uri('outlet?isActive=true'), headers: _headers())
          .timeout(const Duration(seconds: 25)),
    );
    if (response is! Map<String, dynamic> || response['data'] is! List) {
      throw const BackendApiException(
          'Format data outlet dari server tidak valid.');
    }
    return (response['data'] as List)
        .whereType<Map<String, dynamic>>()
        .map(StoreOutlet.fromJson)
        .toList();
  }

  static Future<Map<String, dynamic>> signIn({
    required String identifier,
    required String password,
  }) async {
    final response = await _request(
      () => http
          .post(
            _uri('auth/signin'),
            headers: _headers(),
            body: jsonEncode({
              'identifier': identifier,
              'password': password,
            }),
          )
          .timeout(const Duration(seconds: 25)),
    );
    if (response is! Map<String, dynamic> ||
        response['token'] is! String ||
        (response['_id'] ?? response['id']) == null) {
      throw const BackendApiException(
        'Respons login backend tidak memiliki data sesi yang diperlukan.',
      );
    }
    return response;
  }

  static Future<List<MenuProduct>> getMenuItems() async {
    final response = await _request(
      () => http
          .get(_uri('menu/all-menu-items'), headers: _headers())
          .timeout(const Duration(seconds: 25)),
    );
    if (response is! Map<String, dynamic> || response['data'] is! List) {
      throw const BackendApiException(
          'Format data menu dari server tidak valid.');
    }
    return (response['data'] as List)
        .whereType<Map<String, dynamic>>()
        .map(MenuProduct.fromJson)
        .where((item) =>
            item.id.isNotEmpty &&
            item.name.isNotEmpty &&
            item.isActive &&
            item.isAvailable)
        .toList();
  }

  static Future<Map<String, dynamic>> createMidtransOrder({
    required String outletId,
    required String orderType,
    String? tableNumber,
    required String customerId,
    required String customerName,
    required String phone,
    required String email,
    required Map<String, int> cartItems,
    required Map<String, MenuProduct> productsById,
    required String token,
  }) async {
    final items = cartItems.entries.map((entry) {
      if (!productsById.containsKey(entry.key)) {
        throw const BackendApiException(
          'Ada menu keranjang yang sudah tidak tersedia. Muat ulang menu.',
        );
      }
      return {
        'id': entry.key,
        'quantity': entry.value,
        'selectedAddons': <dynamic>[],
        'selectedToppings': <dynamic>[],
      };
    }).toList();
    if (items.isEmpty) {
      throw const BackendApiException('Keranjang masih kosong.');
    }

    final orderId =
        'APP-${DateTime.now().microsecondsSinceEpoch}-${Random.secure().nextInt(1000000)}';
    final estimatedAmount = cartItems.entries.fold<double>(
      0,
      (total, entry) => total + (productsById[entry.key]!.price * entry.value),
    );

    final response = await _request(
      () => http
          .post(
            _uri('unified-order'),
            headers: {
              ..._headers(token: token),
              'X-Idempotency-Key': orderId,
            },
            body: jsonEncode({
              'order_id': orderId,
              'source': 'App',
              'outletId': outletId,
              'orderType': orderType,
              if (tableNumber != null && tableNumber.trim().isNotEmpty)
                'tableNumber': tableNumber.trim().toUpperCase(),
              'customerId': customerId,
              'user': customerName,
              'contact': {
                'phone': phone,
                if (email.isNotEmpty) 'email': email,
              },
              'delivery_option': 'pickup',
              'paymentDetails': {
                'method': 'qris',
                'gateway': 'snap',
                'amount': estimatedAmount,
                'status': 'pending',
              },
              'items': items,
            }),
          )
          .timeout(const Duration(seconds: 45)),
    );

    if (response is! Map<String, dynamic>) {
      throw const BackendApiException('Respons pembuatan pesanan tidak valid.');
    }
    return response;
  }

  static Future<Map<String, dynamic>> getPaymentStatus(String orderId) async {
    final response = await _request(
      () => http
          .get(
            _uri('getPaymentStatus/${Uri.encodeComponent(orderId)}'),
            headers: _headers(),
          )
          .timeout(const Duration(seconds: 25)),
    );
    if (response is! Map<String, dynamic>) {
      throw const BackendApiException('Respons status pembayaran tidak valid.');
    }
    final data = response['data'];
    if (data is Map<String, dynamic>) return data;
    throw const BackendApiException('Data status pembayaran tidak tersedia.');
  }
}

class MenuProduct {
  final String id;
  final String name;
  final String category;
  final String imageUrl;
  final String description;
  final double price;
  final bool isActive;
  final bool isAvailable;
  final List<String> availableAtIds;

  const MenuProduct({
    required this.id,
    required this.name,
    required this.category,
    required this.imageUrl,
    required this.description,
    required this.price,
    required this.isActive,
    required this.isAvailable,
    required this.availableAtIds,
  });

  factory MenuProduct.fromJson(Map<String, dynamic> json) {
    final category = json['category'];
    final stock = json['stock'];
    final outlets = json['availableAt'];
    final rawPrice =
        json['discountedPrice'] ?? json['originalPrice'] ?? json['price'];
    final numericPrice = rawPrice is num
        ? rawPrice.toDouble()
        : double.tryParse(rawPrice?.toString() ?? '') ?? 0;
    final rawImageUrl = (json['imageUrl'] ?? json['imageURL'] ?? '').toString();
    final parsedImageUrl = Uri.tryParse(rawImageUrl);
    final imageUrl = rawImageUrl.isEmpty || parsedImageUrl == null
        ? ''
        : parsedImageUrl.hasScheme
            ? rawImageUrl
            : Uri.parse(BackendApi.serverBaseUrl)
                .resolve(
                    rawImageUrl.startsWith('/') ? rawImageUrl : '/$rawImageUrl')
                .toString();

    return MenuProduct(
      id: (json['id'] ?? json['_id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      category: category is Map<String, dynamic>
          ? (category['name'] ?? '').toString()
          : (json['mainCategory'] ?? 'Menu').toString(),
      imageUrl: imageUrl,
      description: (json['description'] ?? '').toString(),
      price: numericPrice,
      isActive: json['isActive'] != false,
      isAvailable:
          stock is! Map<String, dynamic> || stock['isAvailable'] != false,
      availableAtIds: outlets is List
          ? outlets
              .map((outlet) => outlet is Map<String, dynamic>
                  ? (outlet['id'] ?? outlet['_id'] ?? '').toString()
                  : outlet.toString())
              .where((id) => id.isNotEmpty)
              .toList()
          : const [],
    );
  }

  bool isAvailableAt(String outletId) =>
      availableAtIds.isEmpty || availableAtIds.contains(outletId);
}

class StoreOutlet {
  final String id;
  final String name;
  final String address;

  const StoreOutlet({
    required this.id,
    required this.name,
    required this.address,
  });

  factory StoreOutlet.fromJson(Map<String, dynamic> json) {
    return StoreOutlet(
      id: (json['_id'] ?? json['id'] ?? '').toString(),
      name: (json['name'] ?? '').toString(),
      address: (json['address'] ?? '').toString(),
    );
  }
}

class BackendApiException implements Exception {
  final String message;

  const BackendApiException(this.message);

  @override
  String toString() => message;
}
