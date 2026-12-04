function quotationCancelledAmount(quotation = {}) {
  const total = (quotation.serviceCancellationHistory || []).filter(entry => entry.status === 'cancelled').reduce((sum, entry) => {
    const explicit = entry.cancelledAmount;
    if (explicit != null && Number.isFinite(Number(explicit))) return sum + Math.max(0, Number(explicit));
    if (entry.previousTotal != null && entry.proposedTotal != null && Number.isFinite(Number(entry.previousTotal)) && Number.isFinite(Number(entry.proposedTotal))) return sum + Math.max(0, Number(entry.previousTotal) - Number(entry.proposedTotal));
    return sum + (entry.items || [entry.item]).filter(Boolean).reduce((value, item) => value + (Number(item.unit) || 1) * (Number(item.basicAmount) || 0), 0);
  }, 0);
  return Math.round(total * 100) / 100;
}
module.exports = { quotationCancelledAmount };
