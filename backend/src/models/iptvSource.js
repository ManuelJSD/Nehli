const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Account = require('./cuentas');

module.exports = sequelize.define('iptv_source', {
    id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
    accountId: { type: DataTypes.INTEGER, allowNull: false, references: { model: Account, key: 'id' }, onDelete: 'CASCADE' },
    name: { type: DataTypes.STRING(120), allowNull: false },
    sourceUrl: { type: DataTypes.TEXT, allowNull: true },
    channels: { type: DataTypes.JSON, allowNull: false, defaultValue: [] }
}, { tableName: 'iptv_sources', timestamps: true });
