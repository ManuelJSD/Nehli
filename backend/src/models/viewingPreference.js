const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Account = require('./cuentas');

module.exports = sequelize.define('viewing_preference', {
    accountId: {
        type: DataTypes.INTEGER, primaryKey: true,
        references: { model: Account, key: 'id' }, onDelete: 'CASCADE'
    },
    key: { type: DataTypes.STRING(64), primaryKey: true },
    category: DataTypes.TEXT,
    title: DataTypes.TEXT
}, { tableName: 'viewing_preferences', timestamps: false });
