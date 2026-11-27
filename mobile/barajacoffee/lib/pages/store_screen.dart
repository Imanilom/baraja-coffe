import 'package:barajacoffee/services/backend_api.dart';
import 'package:flutter/material.dart';

import 'order_screen.dart';

const _barajaGreen = Color(0xFF076A3B);

class StoreScreen extends StatefulWidget {
  final String orderType;

  const StoreScreen({super.key, required this.orderType});

  @override
  State<StoreScreen> createState() => _StoreScreenState();
}

class _StoreScreenState extends State<StoreScreen> {
  List<StoreOutlet> _outlets = [];
  List<MenuProduct> _products = [];
  String? _selectedOutletId;
  String _selectedCategory = 'Semua';
  final Map<String, int> _cartItems = {};
  bool _isLoading = true;
  String? _errorMessage;

  StoreOutlet? get _selectedOutlet {
    for (final outlet in _outlets) {
      if (outlet.id == _selectedOutletId) return outlet;
    }
    return null;
  }

  List<MenuProduct> get _outletProducts {
    final outletId = _selectedOutletId;
    if (outletId == null) return [];
    return _products
        .where((product) => product.isAvailableAt(outletId))
        .toList();
  }

  List<String> get _categories {
    final categories = _outletProducts
        .map((product) => product.category)
        .where((category) => category.isNotEmpty)
        .toSet()
        .toList()
      ..sort();
    return ['Semua', ...categories];
  }

  List<MenuProduct> get _visibleProducts {
    if (_selectedCategory == 'Semua') return _outletProducts;
    return _outletProducts
        .where((product) => product.category == _selectedCategory)
        .toList();
  }

  @override
  void initState() {
    super.initState();
    _loadBackendData();
  }

  Future<void> _loadBackendData() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final results = await Future.wait([
        BackendApi.getOutlets(),
        BackendApi.getMenuItems(),
      ]);
      if (!mounted) return;
      final outlets = results[0] as List<StoreOutlet>;
      final products = results[1] as List<MenuProduct>;
      final validOutlets =
          outlets.where((outlet) => outlet.id.isNotEmpty).toList();
      if (validOutlets.isEmpty) {
        throw const BackendApiException('Belum ada outlet aktif di server.');
      }

      setState(() {
        _outlets = validOutlets;
        _products = products;
        if (!_outlets.any((outlet) => outlet.id == _selectedOutletId)) {
          _selectedOutletId = _outlets.isEmpty ? null : _outlets.first.id;
        }
        _selectedCategory = 'Semua';
        _isLoading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _errorMessage = error.toString();
        _isLoading = false;
      });
    }
  }

  void _updateQuantity(MenuProduct product, int change) {
    setState(() {
      final newQuantity = (_cartItems[product.id] ?? 0) + change;
      if (newQuantity <= 0) {
        _cartItems.remove(product.id);
      } else {
        _cartItems[product.id] = newQuantity;
      }
    });
  }

  void _openCheckout() {
    final outlet = _selectedOutlet;
    if (outlet == null || _cartItems.isEmpty) return;

    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (context) => OrderScreen(
          cartItems: Map<String, int>.from(_cartItems),
          productsById: {
            for (final product in _outletProducts) product.id: product,
          },
          outlet: outlet,
          orderType: widget.orderType,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final totalItems =
        _cartItems.values.fold<int>(0, (total, quantity) => total + quantity);

    return Scaffold(
      backgroundColor: const Color(0xFFF7F8F6),
      appBar: AppBar(
        title: const Text(
          'Pilih menu',
          style: TextStyle(color: Color(0xFF202420)),
        ),
        backgroundColor: Colors.white,
        elevation: 0,
        iconTheme: const IconThemeData(color: Color(0xFF202420)),
      ),
      body: _isLoading
          ? const Center(
              child: CircularProgressIndicator(color: _barajaGreen),
            )
          : _errorMessage != null
              ? _ErrorState(
                  message: _errorMessage!,
                  onRetry: _loadBackendData,
                )
              : Column(
                  children: [
                    _buildOutletPicker(),
                    _buildCategoryPicker(),
                    Expanded(
                      child: _visibleProducts.isEmpty
                          ? const Center(
                              child: Text(
                                'Belum ada menu tersedia di outlet ini.',
                                style: TextStyle(color: Color(0xFF727872)),
                              ),
                            )
                          : ListView.builder(
                              padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                              itemCount: _visibleProducts.length,
                              itemBuilder: (context, index) {
                                final product = _visibleProducts[index];
                                return _buildProductCard(product);
                              },
                            ),
                    ),
                  ],
                ),
      bottomNavigationBar:
          totalItems == 0 || _isLoading || _errorMessage != null
              ? null
              : SafeArea(
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                    color: Colors.white,
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '$totalItems item di keranjang',
                            style: const TextStyle(
                              color: Color(0xFF202420),
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        FilledButton(
                          onPressed: _openCheckout,
                          style: FilledButton.styleFrom(
                            backgroundColor: _barajaGreen,
                            foregroundColor: Colors.white,
                          ),
                          child: const Text('Lanjut checkout'),
                        ),
                      ],
                    ),
                  ),
                ),
    );
  }

  Widget _buildOutletPicker() {
    final outlet = _selectedOutlet;
    return Container(
      color: Colors.white,
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            widget.orderType,
            style: const TextStyle(
              color: _barajaGreen,
              fontSize: 13,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(
            value: _selectedOutletId,
            isExpanded: true,
            decoration: InputDecoration(
              labelText: 'Pilih outlet',
              prefixIcon: const Icon(Icons.storefront_outlined),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
              ),
              contentPadding:
                  const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            ),
            items: _outlets
                .map(
                  (outlet) => DropdownMenuItem(
                    value: outlet.id,
                    child: Text(outlet.name, overflow: TextOverflow.ellipsis),
                  ),
                )
                .toList(),
            onChanged: (outletId) {
              setState(() {
                _selectedOutletId = outletId;
                _selectedCategory = 'Semua';
                _cartItems.removeWhere((productId, _) =>
                    !_outletProducts.any((product) => product.id == productId));
              });
            },
          ),
          if (outlet != null && outlet.address.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              outlet.address,
              style: const TextStyle(color: Color(0xFF727872), fontSize: 12),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildCategoryPicker() {
    return SizedBox(
      height: 56,
      child: ListView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        children: _categories.map((category) {
          final isSelected = category == _selectedCategory;
          return Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: ChoiceChip(
              label: Text(category),
              selected: isSelected,
              selectedColor: _barajaGreen,
              backgroundColor: Colors.white,
              labelStyle: TextStyle(
                color: isSelected ? Colors.white : _barajaGreen,
                fontWeight: FontWeight.w600,
              ),
              side: const BorderSide(color: _barajaGreen),
              onSelected: (_) => setState(() => _selectedCategory = category),
            ),
          );
        }).toList(),
      ),
    );
  }

  Widget _buildProductCard(MenuProduct product) {
    final quantity = _cartItems[product.id] ?? 0;
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      color: Colors.white,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: Color(0xFFE9ECE8)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(10),
        child: Row(
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: SizedBox(
                width: 76,
                height: 76,
                child: product.imageUrl.isEmpty
                    ? _imagePlaceholder()
                    : Image.network(
                        product.imageUrl,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) => _imagePlaceholder(),
                      ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    product.name,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: Color(0xFF202420),
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 5),
                  Text(
                    'Rp ${product.price.toStringAsFixed(0)}',
                    style: const TextStyle(
                      color: _barajaGreen,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
            if (quantity > 0) ...[
              IconButton(
                onPressed: () => _updateQuantity(product, -1),
                icon: const Icon(Icons.remove_circle_outline),
                color: _barajaGreen,
                tooltip: 'Kurangi ${product.name}',
              ),
              Text('$quantity'),
            ],
            IconButton(
              onPressed: () => _updateQuantity(product, 1),
              icon: const Icon(Icons.add_circle_outline),
              color: _barajaGreen,
              tooltip: 'Tambah ${product.name}',
            ),
          ],
        ),
      ),
    );
  }

  Widget _imagePlaceholder() {
    return Container(
      color: const Color(0xFFEAF1EB),
      child: const Icon(Icons.local_cafe_outlined, color: _barajaGreen),
    );
  }
}

class _ErrorState extends StatelessWidget {
  final String message;
  final VoidCallback onRetry;

  const _ErrorState({required this.message, required this.onRetry});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(
              Icons.cloud_off_outlined,
              color: Color(0xFF727872),
              size: 42,
            ),
            const SizedBox(height: 12),
            const Text(
              'Tidak dapat memuat data dari server',
              textAlign: TextAlign.center,
              style: TextStyle(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 6),
            Text(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Color(0xFF727872), fontSize: 12),
            ),
            const SizedBox(height: 14),
            OutlinedButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh),
              label: const Text('Coba lagi'),
            ),
          ],
        ),
      ),
    );
  }
}
