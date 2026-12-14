// Продажи по товарам: та же предметная область и семантика, что в reports.js.
export function salesPipeline(target, calculatedAt) {
  return [
    { $lookup: { from: 'analytics_skus', localField: '_id', foreignField: 'productId', as: 'skus' } },
    { $unwind: { path: '$skus', preserveNullAndEmptyArrays: true } },
    { $lookup: { from: 'analytics_order_items', localField: 'skus.skuId', foreignField: 'skuId', as: 'items' } },
    { $unwind: { path: '$items', preserveNullAndEmptyArrays: true } },
    { $group: {
      _id: '$productId',
      productName: { $first: '$name' },
      totalQuantity: { $sum: { $ifNull: ['$items.quantity', 0] } },
      totalRevenue: { $sum: { $multiply: [
        { $ifNull: ['$items.quantity', 0] },
        { $ifNull: ['$items.fixedPrice', 0] }
      ] } },
      orderIds: { $addToSet: { $ifNull: ['$items.orderId', null] } }
    } },
    { $project: {
      _id: 1, productId: '$_id', productName: 1, totalQuantity: 1,
      totalRevenue: { $round: ['$totalRevenue', 2] },
      orderCount: { $size: { $filter: { input: '$orderIds', as: 'id', cond: { $ne: ['$$id', null] } } } },
      calculatedAt: { $literal: calculatedAt }
    } },
    { $merge: { into: target, on: '_id', whenMatched: 'replace', whenNotMatched: 'insert' } }
  ];
}
