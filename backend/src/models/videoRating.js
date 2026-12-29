const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/mysql');
const Account = require('./cuentas');

module.exports = sequelize.define('video_rating', {
    accountId: { type: DataTypes.INTEGER, primaryKey: true, references: { model: Account, key: 'id' }, onDelete: 'CASCADE' },
    titleKey: { type: DataTypes.STRING(64), primaryKey: true },
    score: { type: DataTypes.INTEGER, allowNull: false }
}, { tableName: 'video_ratings', timestamps: false });
