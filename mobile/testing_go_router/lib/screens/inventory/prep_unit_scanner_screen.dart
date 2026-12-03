import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:hive_ce/hive.dart';
import 'package:qr_code_scanner_plus/qr_code_scanner_plus.dart';
import 'package:uuid/uuid.dart';
import 'package:kasirbaraja/configs/app_config.dart';
import 'package:kasirbaraja/models/device.model.dart';
import 'package:kasirbaraja/services/hive_service.dart';

class PrepUnitScannerScreen extends StatefulWidget {
  const PrepUnitScannerScreen({super.key});

  @override
  State<PrepUnitScannerScreen> createState() => _PrepUnitScannerScreenState();
}

class _PrepUnitScannerScreenState extends State<PrepUnitScannerScreen> {
  final _qrKey = GlobalKey(debugLabel: 'prep-unit-qr');
  final _dio = Dio(
    BaseOptions(
      baseUrl: AppConfig.baseUrl,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 15),
    ),
  );
  QRViewController? _camera;
  List<Map<String, dynamic>> _orders = [];
  String? _selectedOrderId;
  String? _selectedItemId;
  String _outletId = '';
  String _deviceId = '';
  bool _loading = true;
  bool _processing = false;
  bool _cameraOpen = false;
  String? _error;
  String? _pendingCode;
  String? _pendingIdempotencyKey;
  String? _lastSuccessfulCode;

  Map<String, dynamic>? get _selectedOrder {
    for (final order in _orders) {
      if (order['_id']?.toString() == _selectedOrderId) return order;
    }
    return null;
  }

  List<Map<String, dynamic>> get _selectedItems {
    final order = _selectedOrder;
    if (order == null) return [];
    return (order['items'] as List? ?? [])
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList();
  }

  @override
  void initState() {
    super.initState();
    _loadOrders();
  }

  Future<void> _loadOrders() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      _outletId = await HiveService.outletId;
      final token = await HiveService.userToken;
      final device = Hive.box('userBox').get('device') as DeviceModel?;
      _deviceId =
          device?.deviceId.isNotEmpty == true
              ? device!.deviceId
              : device?.id ?? '';
      if (_outletId.isEmpty || token.isEmpty || _deviceId.isEmpty) {
        throw Exception('Outlet, sesi staf, atau device belum tersedia.');
      }
      final response = await _dio.get(
        '/api/product/prep/orders',
        queryParameters: {'outletId': _outletId},
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final values =
          (response.data['data'] as List? ?? [])
              .whereType<Map>()
              .map((order) => Map<String, dynamic>.from(order))
              .toList();
      if (!mounted) return;
      setState(() {
        _orders = values;
        if (values.isNotEmpty) {
          _selectedOrderId = values.first['_id']?.toString();
          final items = values.first['items'] as List? ?? [];
          _selectedItemId =
              items.isNotEmpty ? items.first['_id']?.toString() : null;
        }
      });
    } on DioException catch (error) {
      if (mounted) {
        setState(
          () =>
              _error =
                  error.response?.data?['message']?.toString() ??
                  'Gagal memuat order prep.',
        );
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _onCode(String code) async {
    if (_processing || _selectedOrderId == null || _selectedItemId == null) {
      return;
    }
    if (_pendingCode != code) {
      _pendingCode = code;
      _pendingIdempotencyKey = const Uuid().v4();
    }
    setState(() => _processing = true);
    await _camera?.pauseCamera();
    try {
      final token = await HiveService.userToken;
      final response = await _dio.post(
        '/api/product/prep/scans',
        data: {
          'token': code,
          'orderId': _selectedOrderId,
          'orderItemId': _selectedItemId,
          'outletId': _outletId,
          'deviceId': _deviceId,
          'idempotencyKey': _pendingIdempotencyKey,
          'scannedAt': DateTime.now().toUtc().toIso8601String(),
        },
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final attemptId = response.data['data']?['attempt']?['_id']?.toString();
      if (attemptId == null) {
        throw Exception('Server tidak mengembalikan scan attempt.');
      }
      final result = await _waitForScan(attemptId, token);
      if (!mounted) return;
      final accepted = result['status'] == 'SYNCED';
      _pendingCode = null;
      _pendingIdempotencyKey = null;
      if (accepted) _lastSuccessfulCode = code;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            result['resultMessage']?.toString() ??
                (accepted ? 'Unit berhasil dikonsumsi.' : 'Scan ditolak.'),
          ),
          backgroundColor: accepted ? Colors.green : Colors.red,
        ),
      );
      if (accepted) await _loadOrders();
    } on DioException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              error.response?.data?['message']?.toString() ??
                  'Scan gagal dikirim. Coba lagi saat jaringan tersedia.',
            ),
            backgroundColor: Colors.red,
          ),
        );
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(error.toString()),
            backgroundColor: Colors.red,
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _processing = false);
        await _camera?.resumeCamera();
      }
    }
  }

  Future<Map<String, dynamic>> _waitForScan(
    String attemptId,
    String token,
  ) async {
    for (var index = 0; index < 15; index++) {
      await Future<void>.delayed(const Duration(milliseconds: 800));
      final response = await _dio.get(
        '/api/product/prep/scans/$attemptId',
        options: Options(headers: {'Authorization': 'Bearer $token'}),
      );
      final result = Map<String, dynamic>.from(response.data['data'] as Map);
      if (result['status'] == 'SYNCED' || result['status'] == 'REJECTED') {
        return result;
      }
    }
    throw Exception(
      'Scan masih diproses. Muat ulang status sebelum memindai ulang.',
    );
  }

  void _onCameraCreated(QRViewController controller) {
    _camera = controller;
    controller.scannedDataStream.listen((scan) {
      final code = scan.code;
      if (code != null && code.isNotEmpty && code != _lastSuccessfulCode) {
        unawaited(_onCode(code));
      }
    });
  }

  @override
  void dispose() {
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final items = _selectedItems;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Scan unit prep'),
        actions: [
          IconButton(
            onPressed: _loading ? null : _loadOrders,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body:
          _loading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
              ? Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(_error!, textAlign: TextAlign.center),
                      const SizedBox(height: 12),
                      FilledButton(
                        onPressed: _loadOrders,
                        child: const Text('Coba lagi'),
                      ),
                    ],
                  ),
                ),
              )
              : _orders.isEmpty
              ? const Center(
                child: Text('Tidak ada order berjalan dengan item prep UNIT.'),
              )
              : Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      children: [
                        DropdownButtonFormField<String>(
                          initialValue: _selectedOrderId,
                          decoration: const InputDecoration(
                            labelText: 'Order',
                            border: OutlineInputBorder(),
                          ),
                          items:
                              _orders
                                  .map(
                                    (value) => DropdownMenuItem(
                                      value: value['_id'].toString(),
                                      child: Text(
                                        '${value['order_id']} · ${value['status']}',
                                      ),
                                    ),
                                  )
                                  .toList(),
                          onChanged: (value) {
                            final found = _orders.firstWhere(
                              (entry) => entry['_id'].toString() == value,
                            );
                            final newItems = found['items'] as List? ?? [];
                            setState(() {
                              _selectedOrderId = value;
                              _selectedItemId =
                                  newItems.isEmpty
                                      ? null
                                      : newItems.first['_id'].toString();
                            });
                          },
                        ),
                        const SizedBox(height: 12),
                        DropdownButtonFormField<String>(
                          initialValue:
                              items.any(
                                    (item) =>
                                        item['_id']?.toString() ==
                                        _selectedItemId,
                                  )
                                  ? _selectedItemId
                                  : null,
                          decoration: const InputDecoration(
                            labelText: 'Item order',
                            border: OutlineInputBorder(),
                          ),
                          items:
                              items
                                  .map(
                                    (item) => DropdownMenuItem(
                                      value: item['_id'].toString(),
                                      child: Text(
                                        '${item['name']} × ${item['quantity']}',
                                      ),
                                    ),
                                  )
                                  .toList(),
                          onChanged:
                              (value) =>
                                  setState(() => _selectedItemId = value),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    child:
                        _cameraOpen
                            ? Stack(
                              children: [
                                QRView(
                                  key: _qrKey,
                                  onQRViewCreated: _onCameraCreated,
                                  overlay: QrScannerOverlayShape(
                                    borderColor: Colors.green,
                                    borderRadius: 12,
                                    borderLength: 28,
                                    borderWidth: 8,
                                    cutOutSize:
                                        MediaQuery.of(context).size.width * .65,
                                  ),
                                ),
                                Positioned(
                                  top: 12,
                                  right: 12,
                                  child: IconButton.filled(
                                    onPressed: () async {
                                      await _camera?.pauseCamera();
                                      if (mounted) {
                                        setState(() => _cameraOpen = false);
                                      }
                                    },
                                    icon: const Icon(Icons.close),
                                  ),
                                ),
                                Positioned(
                                  bottom: 20,
                                  left: 20,
                                  right: 20,
                                  child: Text(
                                    _processing
                                        ? 'Memproses scan…'
                                        : 'Arahkan kamera ke label unit prep',
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ),
                              ],
                            )
                            : Center(
                              child: FilledButton.icon(
                                onPressed:
                                    _selectedItemId == null
                                        ? null
                                        : () =>
                                            setState(() => _cameraOpen = true),
                                icon: const Icon(Icons.qr_code_scanner),
                                label: const Text('Buka scanner'),
                              ),
                            ),
                  ),
                ],
              ),
    );
  }
}
