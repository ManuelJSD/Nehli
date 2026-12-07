const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');

module.exports = sequelize.define('trakt_connection', {
    accountId: { type: DataTypes.INTEGER, primaryKey: true },
    credentials: { type: DataTypes.TEXT, allowNull: false }
}, { tableName: 'trakt_connections', timestamps: false });
