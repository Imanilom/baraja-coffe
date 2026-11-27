import 'package:barajacoffee/services/backend_api.dart';
import 'package:flutter/material.dart';
import 'package:hive_flutter/hive_flutter.dart';

import 'payment_status_screen.dart';

const _barajaGreen = Color(0xFF076A3B);

class OrderScreen extends StatefulWidget {
  final Map<String, int> cartItems;
  final Map<String, MenuProduct> productsById;
  final StoreOutlet? outlet;
  final String orderType;

  const OrderScreen({
    super.key,
    required this.cartItems,
    this.productsById = const {},
    this.outlet,
    this.orderType = 'Pickup',
  });

  @override
  State<OrderScreen> createState() => _OrderScreenState();
}

class _OrderScreenState extends State<OrderScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _nameController;
  late final TextEditingController _phoneController;
  late final TextEditingController _emailController;
  late final TextEditingController _tableController;
  bool _isSubmitting = false;

  bool get _isDineIn => widget.orderType.toLowerCase() == 'dine-in';
  bool get _isDelivery => widget.orderType.toLowerCase() == 'delivery';

  double get _subtotal => widget.cartItems.entries.fold<double>(
        0,
        (total, entry) =>
            total + (widget.productsById[entry.key]?.price ?? 0) * entry.value,
      );

  int get _itemCount =>
      widget.cartItems.values.fold<int>(0, (total, value) => total + value);

  @override
  void initState() {
    super.initState();
    final authBox = Hive.isBoxOpen('authBox') ? Hive.box('authBox') : null;
    _nameController = TextEditingController(
        text: authBox?.get('user_name')?.toString() ?? '');
    _phoneController = TextEditingController(
        text: authBox?.get('user_phone')?.toString() ?? '');
    _emailController = TextEditingController(
        text: authBox?.get('user_email')?.toString() ?? '');
    _tableController = TextEditingController();
  }

  @override
  void dispose() {
    _nameController.dispose();
    _phoneController.dispose();
    _emailController.dispose();
    _tableController.dispose();
    super.dispose();
  }

  Future<void> _createOrder() async {
    if (_isDelivery) {
      _showMessage(
        'Delivery belum dapat diproses: backend belum menerima alamat dan koordinat outlet dari aplikasi.',
      );
      return;
    }
    if (!_formKey.currentState!.validate()) return;

    final authBox = Hive.isBoxOpen('authBox') ? Hive.box('authBox') : null;
    final token = authBox?.get('auth_token')?.toString() ?? '';
    final customerId = authBox?.get('user_id')?.toString() ?? '';
    final outlet = widget.outlet;
    if (outlet == null) {
      _showMessage(
          'Pilih outlet dan menu dari halaman pemesanan terlebih dahulu.');
      return;
    }
    if (token.isEmpty || customerId.isEmpty) {
      _showMessage('Silakan masuk kembali untuk membuat pesanan.');
      return;
    }

    setState(() => _isSubmitting = true);
    try {
      final response = await BackendApi.createMidtransOrder(
        outletId: outlet.id,
        orderType: _isDineIn ? 'Dine-In' : 'Pickup',
        tableNumber: _isDineIn ? _tableController.text : null,
        customerId: customerId,
        customerName: _nameController.text.trim(),
        phone: _phoneController.text.trim(),
        email: _emailController.text.trim(),
        cartItems: widget.cartItems,
        productsById: widget.productsById,
        token: token,
      );

      final orderId =
          (response['orderId'] ?? response['orderNumber'] ?? '').toString();
      final midtrans = response['midtrans'];
      final redirectUrl = midtrans is Map<String, dynamic>
          ? (midtrans['redirect_url'] ?? midtrans['redirectUrl'] ?? '')
              .toString()
          : '';
      if (response['status'] != 'waiting_payment' ||
          orderId.isEmpty ||
          redirectUrl.isEmpty) {
        throw const BackendApiException(
          'Server belum mengembalikan tautan pembayaran Midtrans.',
        );
      }

      if (!mounted) return;
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (context) => PaymentStatusScreen(
            orderId: orderId,
            redirectUrl: redirectUrl,
          ),
        ),
      );
    } catch (error) {
      if (mounted) _showMessage(error.toString());
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  void _showMessage(String message) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message)),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFF7F8F6),
      appBar: AppBar(
        title: const Text(
          'Checkout',
          style: TextStyle(color: Color(0xFF202420)),
        ),
        backgroundColor: Colors.white,
        iconTheme: const IconThemeData(color: Color(0xFF202420)),
        elevation: 0,
      ),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            _sectionCard(
              title: 'Ringkasan pesanan',
              child: Column(
                children: [
                  for (final entry in widget.cartItems.entries)
                    _buildOrderItem(entry.key, entry.value),
                  const Divider(height: 24),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('Subtotal ($_itemCount item)'),
                      Text(
                        'Rp ${_subtotal.toStringAsFixed(0)}',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  const Align(
                    alignment: Alignment.centerLeft,
                    child: Text(
                      'Pajak/biaya layanan akan dihitung oleh server.',
                      style: TextStyle(
                        color: Color(0xFF727872),
                        fontSize: 12,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            _sectionCard(
              title: 'Outlet & layanan',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    widget.outlet?.name ??
                        'Pilih outlet dari halaman pemesanan',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  if (widget.outlet?.address.isNotEmpty == true) ...[
                    const SizedBox(height: 3),
                    Text(
                      widget.outlet!.address,
                      style: const TextStyle(
                        color: Color(0xFF727872),
                        fontSize: 12,
                      ),
                    ),
                  ],
                  const SizedBox(height: 8),
                  Text('Jenis pesanan: ${widget.orderType}'),
                  if (_isDineIn) ...[
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _tableController,
                      textCapitalization: TextCapitalization.characters,
                      decoration: const InputDecoration(
                        labelText: 'Nomor meja',
                        prefixIcon: Icon(Icons.table_bar_outlined),
                      ),
                      validator: (value) {
                        if (_isDineIn &&
                            (value == null || value.trim().isEmpty)) {
                          return 'Nomor meja harus diisi';
                        }
                        return null;
                      },
                    ),
                  ],
                  if (_isDelivery) ...[
                    const SizedBox(height: 10),
                    const Text(
                      'Delivery belum tersedia untuk aplikasi. Silakan pilih Pickup atau Dine-in.',
                      style: TextStyle(color: Colors.red, fontSize: 12),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 12),
            _sectionCard(
              title: 'Data pelanggan',
              child: Column(
                children: [
                  TextFormField(
                    controller: _nameController,
                    textCapitalization: TextCapitalization.words,
                    decoration: const InputDecoration(
                      labelText: 'Nama',
                      prefixIcon: Icon(Icons.person_outline),
                    ),
                    validator: (value) => value == null || value.trim().isEmpty
                        ? 'Nama harus diisi'
                        : null,
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: _phoneController,
                    keyboardType: TextInputType.phone,
                    decoration: const InputDecoration(
                      labelText: 'Nomor WhatsApp',
                      prefixIcon: Icon(Icons.phone_outlined),
                    ),
                    validator: (value) =>
                        value == null || value.trim().length < 8
                            ? 'Masukkan nomor telepon yang valid'
                            : null,
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: _emailController,
                    keyboardType: TextInputType.emailAddress,
                    decoration: const InputDecoration(
                      labelText: 'Email (opsional)',
                      prefixIcon: Icon(Icons.email_outlined),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            _sectionCard(
              title: 'Pembayaran',
              child: const Row(
                children: [
                  Icon(Icons.verified_user_outlined, color: _barajaGreen),
                  SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      'Pembayaran aman melalui Midtrans. Pilih metode yang tersedia di halaman pembayaran.',
                      style: TextStyle(fontSize: 13, height: 1.4),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 92),
          ],
        ),
      ),
      bottomNavigationBar: SafeArea(
        child: Container(
          padding: const EdgeInsets.all(16),
          color: Colors.white,
          child: SizedBox(
            height: 50,
            child: FilledButton(
              onPressed: _isSubmitting || _isDelivery ? null : _createOrder,
              style: FilledButton.styleFrom(
                backgroundColor: _barajaGreen,
                foregroundColor: Colors.white,
              ),
              child: _isSubmitting
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : Text('Bayar • Rp ${_subtotal.toStringAsFixed(0)} + pajak'),
            ),
          ),
        ),
      ),
    );
  }

  Widget _sectionCard({required String title, required Widget child}) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE9ECE8)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              color: Color(0xFF202420),
              fontSize: 16,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 12),
          child,
        ],
      ),
    );
  }

  Widget _buildOrderItem(String productId, int quantity) {
    final product = widget.productsById[productId];
    if (product == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        children: [
          Expanded(child: Text(product.name)),
          Text('$quantity × Rp ${product.price.toStringAsFixed(0)}'),
        ],
      ),
    );
  }
}
