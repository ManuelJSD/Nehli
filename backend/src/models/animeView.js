const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Cuenta = require('./cuentas');

module.exports = sequelize.define('anime_view', {
    accountId: {
        type: DataTypes.INTEGER, primaryKey: true,
        references: { model: Cuenta, key: 'id' }, onDelete: 'CASCADE'
    },
    name: { type: DataTypes.STRING(60), primaryKey: true, allowNull: false },
    filters: { type: DataTypes.TEXT, allowNull: false },
    isDefault: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }
}, { tableName: 'anime_views', timestamps: true });
