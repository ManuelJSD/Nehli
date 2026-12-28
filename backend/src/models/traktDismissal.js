const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Cuenta = require('./cuentas');

module.exports = sequelize.define('trakt_dismissal', {
    accountId: {
        type: DataTypes.INTEGER, primaryKey: true,
        references: { model: Cuenta, key: 'id' }, onDelete: 'CASCADE'
    },
    type: { type: DataTypes.STRING(10), primaryKey: true, allowNull: false },
    traktId: { type: DataTypes.INTEGER.UNSIGNED, primaryKey: true, allowNull: false }
}, { tableName: 'trakt_dismissals', timestamps: false });
