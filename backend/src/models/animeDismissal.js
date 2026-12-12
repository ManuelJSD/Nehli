const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Cuenta = require('./cuentas');

module.exports = sequelize.define('anime_dismissal', {
    accountId: {
        type: DataTypes.INTEGER, primaryKey: true,
        references: { model: Cuenta, key: 'id' }, onDelete: 'CASCADE'
    },
    animeId: { type: DataTypes.INTEGER.UNSIGNED, primaryKey: true }
}, { tableName: 'anime_dismissals', timestamps: false });
