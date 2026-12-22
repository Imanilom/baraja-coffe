const RESERVATION_ONLY_DEPOSIT = 100000;
const FOOD_DEPOSIT_RATE = 0.3;
const FOOD_TAX_RATE = 0.1;

export function calculatePublicReservationPayment(foodTotal) {
  const normalizedFoodTotal = Math.max(0, Math.round(Number(foodTotal) || 0));

  if (normalizedFoodTotal === 0) {
    return {
      foodTotal: 0,
      taxAmount: 0,
      grandTotal: RESERVATION_ONLY_DEPOSIT,
      downPaymentAmount: RESERVATION_ONLY_DEPOSIT,
      remainingAmount: 0
    };
  }

  const taxAmount = Math.round(normalizedFoodTotal * FOOD_TAX_RATE);
  const grandTotal = normalizedFoodTotal + taxAmount;
  const downPaymentAmount = Math.round(normalizedFoodTotal * FOOD_DEPOSIT_RATE);

  return {
    foodTotal: normalizedFoodTotal,
    taxAmount,
    grandTotal,
    downPaymentAmount,
    remainingAmount: grandTotal - downPaymentAmount
  };
}
