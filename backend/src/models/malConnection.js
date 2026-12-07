const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');

module.exports = sequelize.define('mal_connection', {
    accountId: { type: DataTypes.INTEGER, primaryKey: true },
    username: { type: DataTypes.STRING(100), allowNull: false },
    credentials: { type: DataTypes.TEXT, allowNull: false }
}, { tableName: 'mal_connections', timestamps: false });
