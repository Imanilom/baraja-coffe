import 'dart:async';

import 'package:barajacoffee/services/backend_api.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

const _barajaGreen = Color(0xFF076A3B);

class PaymentStatusScreen extends StatefulWidget {
  final String orderId;
  final String redirectUrl;

  const PaymentStatusScreen({
    super.key,
    required this.orderId,
    required this.redirectUrl,
  });

  @override
  State<PaymentStatusScreen> createState() => _PaymentStatusScreenState();
}

class _PaymentStatusScreenState extends State<PaymentStatusScreen>
    with WidgetsBindingObserver {
  Timer? _pollTimer;
  String _paymentStatus = 'pending';
  String? _errorMessage;
  bool _isChecking = false;
  bool _isOpeningPayment = false;

  bool get _isPaid =>
      const {'settlement', 'capture', 'completed'}.contains(_paymentStatus);

  bool get _isFailed =>
      const {'deny', 'cancel', 'expire', 'failed'}.contains(_paymentStatus);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _openPaymentPage();
    _refreshPaymentStatus();
    _pollTimer = Timer.periodic(
      const Duration(seconds: 5),
      (_) => _refreshPaymentStatus(),
    );
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !_isPaid && !_isFailed) {
      _refreshPaymentStatus();
    }
  }

  Future<void> _openPaymentPage() async {
    final uri = Uri.tryParse(widget.redirectUrl);
    if (uri == null || !{'https', 'http'}.contains(uri.scheme)) {
      setState(() {
        _errorMessage = 'Tautan pembayaran Midtrans tidak valid.';
      });
      return;
    }

    setState(() => _isOpeningPayment = true);
    try {
      final opened = await launchUrl(
        uri,
        mode: LaunchMode.externalApplication,
      );
      if (!opened && mounted) {
        setState(() {
          _errorMessage = 'Tidak dapat membuka halaman pembayaran.';
        });
      }
    } catch (error) {
      if (mounted) setState(() => _errorMessage = error.toString());
    } finally {
      if (mounted) setState(() => _isOpeningPayment = false);
    }
  }

  Future<void> _refreshPaymentStatus() async {
    if (_isChecking || _isPaid || _isFailed) return;
    setState(() => _isChecking = true);
    try {
      final payment = await BackendApi.getPaymentStatus(widget.orderId);
      final status = (payment['status'] ?? '').toString().toLowerCase();
      if (status.isEmpty) {
        throw const BackendApiException('Status pembayaran belum tersedia.');
      }
      if (!mounted) return;
      setState(() {
        _paymentStatus = status;
        _errorMessage = null;
      });
      if (_isPaid || _isFailed) _pollTimer?.cancel();
    } catch (error) {
      if (mounted) setState(() => _errorMessage = error.toString());
    } finally {
      if (mounted) setState(() => _isChecking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final title = _isPaid
        ? 'Pembayaran berhasil'
        : _isFailed
            ? 'Pembayaran belum berhasil'
            : 'Menunggu pembayaran';
    final icon = _isPaid
        ? Icons.check_circle_outline
        : _isFailed
            ? Icons.error_outline
            : Icons.hourglass_top_rounded;
    final color = _isPaid
        ? _barajaGreen
        : _isFailed
            ? Colors.red
            : Colors.orange.shade700;

    return Scaffold(
      backgroundColor: const Color(0xFFF7F8F6),
      appBar: AppBar(
        title: const Text(
          'Status pembayaran',
          style: TextStyle(color: Color(0xFF202420)),
        ),
        backgroundColor: Colors.white,
        iconTheme: const IconThemeData(color: Color(0xFF202420)),
        elevation: 0,
      ),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: const Color(0xFFE9ECE8)),
            ),
            child: Column(
              children: [
                Icon(icon, size: 62, color: color),
                const SizedBox(height: 14),
                Text(
                  title,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  'Pesanan ${widget.orderId}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Color(0xFF727872)),
                ),
                const SizedBox(height: 8),
                Text(
                  'Status server: $_paymentStatus',
                  style: const TextStyle(color: Color(0xFF727872)),
                ),
                if (!_isPaid && !_isFailed) ...[
                  const SizedBox(height: 12),
                  const Text(
                    'Selesaikan pembayaran di halaman Midtrans. Status akan diperbarui otomatis setelah server menerima konfirmasi.',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      color: Color(0xFF555D56),
                      fontSize: 13,
                      height: 1.4,
                    ),
                  ),
                ],
                if (_errorMessage != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    _errorMessage!,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: Colors.red, fontSize: 12),
                  ),
                ],
                const SizedBox(height: 20),
                if (!_isPaid)
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: _isOpeningPayment ? null : _openPaymentPage,
                      icon: const Icon(Icons.open_in_new),
                      label: Text(
                        _isOpeningPayment
                            ? 'Membuka Midtrans...'
                            : 'Buka pembayaran Midtrans',
                      ),
                    ),
                  ),
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: _isChecking ? null : _refreshPaymentStatus,
                    style: FilledButton.styleFrom(
                      backgroundColor: _barajaGreen,
                      foregroundColor: Colors.white,
                    ),
                    icon: _isChecking
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.refresh),
                    label: const Text('Periksa status pembayaran'),
                  ),
                ),
                if (_isPaid) ...[
                  const SizedBox(height: 8),
                  SizedBox(
                    width: double.infinity,
                    child: TextButton(
                      onPressed: () => Navigator.popUntil(
                        context,
                        (route) =>
                            route.settings.name == '/main' || route.isFirst,
                      ),
                      child: const Text('Kembali ke beranda'),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
