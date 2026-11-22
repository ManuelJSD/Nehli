const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');

module.exports = sequelize.define('revoked_session', {
    id: { type: DataTypes.STRING(36), primaryKey: true },
    expiresAt: { type: DataTypes.DATE, allowNull: false }
}, { tableName: 'revoked_sessions', timestamps: false, indexes: [{ fields: ['expiresAt'] }] });
