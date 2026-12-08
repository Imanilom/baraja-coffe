import AppConfig from '../models/AppConfig.model.js';

const getConfigValidationError = (key, value) => {
    if (['cashierQrisGateway', 'webOrderQrisGateway'].includes(key) &&
        !['btn', 'midtrans'].includes(value)) {
        return `Config '${key}' must be 'btn' or 'midtrans'`;
    }
    if (['midtransEnabled', 'btnQrisEnabled'].includes(key) &&
        typeof value !== 'boolean') {
        return `Config '${key}' must be a boolean`;
    }
    return null;
};

/**
 * Get all app configuration settings
 * GET /api/app-config
 */
export const getAppConfig = async (req, res) => {
    try {
        const configs = await AppConfig.getAllConfigs();

        // Set defaults if not found in database
        const result = {
            useDiscountPrice: configs.useDiscountPrice ?? true,
            midtransEnabled: configs.midtransEnabled ?? true,
            btnQrisEnabled: configs.btnQrisEnabled ?? true,
            cashierQrisGateway: configs.cashierQrisGateway ?? 'btn',
            webOrderQrisGateway: configs.webOrderQrisGateway ?? 'btn',
            ...configs
        };

        return res.status(200).json({
            success: true,
            data: result
        });
    } catch (error) {
        console.error('Error getting app config:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to get app configuration',
            error: error.message
        });
    }
};

/**
 * Update a specific config setting
 * PUT /api/app-config/:key
 */
export const updateAppConfig = async (req, res) => {
    try {
        const { key } = req.params;
        const { value, description } = req.body;

        if (value === undefined) {
            return res.status(400).json({
                success: false,
                message: 'Value is required'
            });
        }

        const validationError = getConfigValidationError(key, value);
        if (validationError) {
            return res.status(400).json({
                success: false,
                message: validationError
            });
        }

        const config = await AppConfig.setConfig(
            key,
            value,
            description || '',
            req.user?.username || 'admin'
        );

        return res.status(200).json({
            success: true,
            message: `Config '${key}' updated successfully`,
            data: config
        });
    } catch (error) {
        console.error('Error updating app config:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to update app configuration',
            error: error.message
        });
    }
};

/**
 * Update multiple configuration settings
 * PUT /api/app-config/bulk
 */
export const updateAppConfigs = async (req, res) => {
    const { settings } = req.body;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
        Object.keys(settings).length === 0) {
        return res.status(400).json({
            success: false,
            message: 'A non-empty settings object is required'
        });
    }

    for (const [key, value] of Object.entries(settings)) {
        const validationError = getConfigValidationError(key, value);
        if (validationError) {
            return res.status(400).json({
                success: false,
                message: validationError
            });
        }
    }

    try {
        const updatedConfigs = {};
        for (const [key, value] of Object.entries(settings)) {
            const config = await AppConfig.setConfig(
                key,
                value,
                '',
                req.user?.username || 'admin'
            );
            updatedConfigs[key] = config.value;
        }

        return res.status(200).json({
            success: true,
            message: 'App configuration updated successfully',
            data: updatedConfigs
        });
    } catch (error) {
        console.error('Error updating app configs:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to update app configuration',
            error: error.message
        });
    }
};

/**
 * Initialize default configs (run once on setup)
 * POST /api/app-config/init
 */
export const initializeDefaultConfigs = async (req, res) => {
    try {
        const defaults = [
            {
                key: 'useDiscountPrice',
                value: true,
                description: 'Toggle untuk mengaktifkan/menonaktifkan harga diskon. true = pakai harga diskon, false = pakai harga asli'
            },
            {
                key: 'midtransEnabled',
                value: true,
                description: 'Status aktif payment gateway Midtrans'
            },
            {
                key: 'btnQrisEnabled',
                value: true,
                description: 'Status aktif payment gateway QR API BTN'
            },
            {
                key: 'cashierQrisGateway',
                value: 'btn',
                description: "Gateway QRIS yang dipakai Kasir/POS ('btn' atau 'midtrans')"
            },
            {
                key: 'webOrderQrisGateway',
                value: 'btn',
                description: "Gateway QRIS yang dipakai Order Meja / Web ('btn' atau 'midtrans')"
            }
        ];

        for (const config of defaults) {
            const existing = await AppConfig.findOne({ key: config.key });
            if (!existing) {
                await AppConfig.setConfig(config.key, config.value, config.description, 'system');
                console.log(`✅ Created config: ${config.key} = ${config.value}`);
            }
        }

        const allConfigs = await AppConfig.getAllConfigs();

        return res.status(200).json({
            success: true,
            message: 'Default configs initialized',
            data: allConfigs
        });
    } catch (error) {
        console.error('Error initializing configs:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to initialize configs',
            error: error.message
        });
    }
};
