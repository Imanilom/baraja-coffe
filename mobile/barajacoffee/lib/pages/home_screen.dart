import 'package:flutter/material.dart';
import 'package:barajacoffee/services/backend_api.dart';
import 'store_screen.dart';

const _barajaGreen = Color(0xFF076A3B);
const _pageBackground = Color(0xFFF7F8F6);

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  late Future<List<MenuProduct>> _featuredMenu;

  @override
  void initState() {
    super.initState();
    _featuredMenu = BackendApi.getMenuItems();
  }

  void _openMenu(BuildContext context, String orderType) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (context) => StoreScreen(orderType: orderType),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _pageBackground,
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 20, 20, 28),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 46,
                    height: 46,
                    decoration: BoxDecoration(
                      color: _barajaGreen,
                      borderRadius: BorderRadius.circular(15),
                    ),
                    child: const Icon(
                      Icons.coffee,
                      color: Colors.white,
                      size: 25,
                    ),
                  ),
                  const SizedBox(width: 12),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Baraja Coffee',
                          style: TextStyle(
                            color: Color(0xFF202420),
                            fontSize: 18,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        SizedBox(height: 3),
                        Text(
                          'Kopi enak, pesan lebih mudah',
                          style: TextStyle(
                            color: Color(0xFF727872),
                            fontSize: 13,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'Mulai pesan',
                    onPressed: () => _openMenu(context, 'Pickup'),
                    icon: const Icon(
                      Icons.shopping_bag_outlined,
                      color: _barajaGreen,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 24),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(22),
                decoration: BoxDecoration(
                  color: _barajaGreen,
                  borderRadius: BorderRadius.circular(22),
                ),
                child: Stack(
                  children: [
                    const Positioned(
                      right: 0,
                      bottom: 0,
                      child: Icon(
                        Icons.local_cafe_rounded,
                        color: Color(0x33FFFFFF),
                        size: 102,
                      ),
                    ),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 5,
                          ),
                          decoration: BoxDecoration(
                            color: const Color(0x29FFFFFF),
                            borderRadius: BorderRadius.circular(20),
                          ),
                          child: const Text(
                            'BAR AJA, BARU SEMANGAT',
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 10,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.7,
                            ),
                          ),
                        ),
                        const SizedBox(height: 16),
                        const Text(
                          'Waktunya ngopi',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 25,
                            fontWeight: FontWeight.w700,
                            height: 1.15,
                          ),
                        ),
                        const SizedBox(height: 7),
                        const Text(
                          'Pilih menu favoritmu dan pesan dalam beberapa langkah.',
                          style: TextStyle(
                            color: Color(0xFFE5F0E9),
                            fontSize: 13,
                            height: 1.4,
                          ),
                        ),
                        const SizedBox(height: 18),
                        FilledButton(
                          onPressed: () => _openMenu(context, 'Pickup'),
                          style: FilledButton.styleFrom(
                            backgroundColor: Colors.white,
                            foregroundColor: _barajaGreen,
                            padding: const EdgeInsets.symmetric(
                              horizontal: 17,
                              vertical: 12,
                            ),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                'Pesan sekarang',
                                style: TextStyle(fontWeight: FontWeight.w700),
                              ),
                              SizedBox(width: 8),
                              Icon(Icons.arrow_forward_rounded, size: 18),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 28),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    'Pilihan menu',
                    style: TextStyle(
                      color: Color(0xFF202420),
                      fontSize: 19,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  TextButton(
                    onPressed: () => _openMenu(context, 'Pickup'),
                    child: const Text(
                      'Lihat semua',
                      style: TextStyle(color: _barajaGreen),
                    ),
                  ),
                ],
              ),
              FutureBuilder<List<MenuProduct>>(
                future: _featuredMenu,
                builder: (context, snapshot) {
                  if (snapshot.hasError) {
                    return Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Row(
                        children: [
                          const Expanded(
                            child: Text(
                              'Menu belum dapat dimuat dari server.',
                              style: TextStyle(
                                color: Color(0xFF727872),
                                fontSize: 12,
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Muat ulang menu',
                            onPressed: () => setState(
                              () => _featuredMenu = BackendApi.getMenuItems(),
                            ),
                            icon:
                                const Icon(Icons.refresh, color: _barajaGreen),
                          ),
                        ],
                      ),
                    );
                  }
                  if (!snapshot.hasData) {
                    return const SizedBox(
                      height: 92,
                      child: Center(
                        child: CircularProgressIndicator(
                          color: _barajaGreen,
                          strokeWidth: 2,
                        ),
                      ),
                    );
                  }

                  final products = snapshot.data!.take(3).toList();
                  if (products.isEmpty) {
                    return const Text(
                      'Belum ada menu yang tersedia.',
                      style: TextStyle(color: Color(0xFF727872), fontSize: 13),
                    );
                  }
                  return SizedBox(
                    height: 148,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: products.length,
                      separatorBuilder: (_, __) => const SizedBox(width: 10),
                      itemBuilder: (context, index) {
                        final product = products[index];
                        return _FeaturedMenuCard(
                          product: product,
                          onTap: () => _openMenu(context, 'Pickup'),
                        );
                      },
                    ),
                  );
                },
              ),
              const SizedBox(height: 20),
              const Text(
                'Pilih cara pesan',
                style: TextStyle(
                  color: Color(0xFF202420),
                  fontSize: 19,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 5),
              const Text(
                'Kami siapkan sesuai caramu menikmati kopi.',
                style: TextStyle(color: Color(0xFF727872), fontSize: 13),
              ),
              const SizedBox(height: 15),
              Row(
                children: [
                  Expanded(
                    child: _OrderTypeCard(
                      title: 'Dine-in',
                      subtitle: 'Nikmati di tempat',
                      icon: Icons.storefront_outlined,
                      onTap: () => _openMenu(context, 'Dine-in'),
                    ),
                  ),
                  const SizedBox(width: 11),
                  Expanded(
                    child: _OrderTypeCard(
                      title: 'Pickup',
                      subtitle: 'Ambil sendiri',
                      icon: Icons.shopping_bag_outlined,
                      onTap: () => _openMenu(context, 'Pickup'),
                    ),
                  ),
                  const SizedBox(width: 11),
                  Expanded(
                    child: _OrderTypeCard(
                      title: 'Delivery',
                      subtitle: 'Segera hadir',
                      icon: Icons.delivery_dining_outlined,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 24),
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0xFFE9ECE8)),
                ),
                child: const Row(
                  children: [
                    Icon(Icons.touch_app_outlined, color: _barajaGreen),
                    SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        'Pilih cara pesan, tentukan menu, lalu lanjutkan ke checkout.',
                        style: TextStyle(
                          color: Color(0xFF555D56),
                          fontSize: 13,
                          height: 1.4,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _FeaturedMenuCard extends StatelessWidget {
  final MenuProduct product;
  final VoidCallback? onTap;

  const _FeaturedMenuCard({required this.product, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 190,
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(15),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(15),
          child: Container(
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(15),
              border: Border.all(color: const Color(0xFFE9ECE8)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Icon(
                  Icons.local_cafe_outlined,
                  color: _barajaGreen,
                  size: 25,
                ),
                const Spacer(),
                Text(
                  product.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: Color(0xFF202420),
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  'Rp ${product.price.toStringAsFixed(0)}',
                  style: const TextStyle(
                    color: _barajaGreen,
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _OrderTypeCard extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final VoidCallback? onTap;

  const _OrderTypeCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          constraints: const BoxConstraints(minHeight: 121),
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: const Color(0xFFE9ECE8)),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(
                icon,
                color: onTap == null ? const Color(0xFF929892) : _barajaGreen,
                size: 27,
              ),
              const SizedBox(height: 9),
              Text(
                title,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: onTap == null
                      ? const Color(0xFF929892)
                      : const Color(0xFF202420),
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                subtitle,
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: onTap == null
                      ? const Color(0xFF929892)
                      : const Color(0xFF727872),
                  fontSize: 10,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
