const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Account = require('./cuentas');

module.exports = sequelize.define('music_listening', {
    accountId: {
        type: DataTypes.INTEGER, primaryKey: true,
        references: { model: Account, key: 'id' }, onDelete: 'CASCADE'
    },
    trackId: { type: DataTypes.STRING(64), primaryKey: true },
    plays: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    lastPlayed: { type: DataTypes.DATE, allowNull: false }
}, { tableName: 'music_listening', timestamps: false });