function isActiveUser(user = {}) {
  const value = user.isActive === undefined ? user.active : user.isActive;
  return !(value === false || value === 0 || ['false', '0', 'inactive'].includes(String(value ?? '').trim().toLowerCase()));
}
module.exports = { isActiveUser };
