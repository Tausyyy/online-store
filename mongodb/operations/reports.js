import { MongoClient } from 'mongodb';

const URI =
  process.env.MONGODB_URI ??
  'mongodb://localhost:27017,localhost:27018,localhost:27019/online_store?replicaSet=rs0';

async function main() {
  const client = new MongoClient(URI);

  try {
    await client.connect();
    const db = client.db('online_store');

    const report = await db.collection('analytics_products').aggregate([
      {
        $lookup: {
          from: 'analytics_skus',
          localField: '_id',
          foreignField: 'productId',
          as: 'skus'
        }
      },
      {
  $unwind: {
    path: '$skus',
    preserveNullAndEmptyArrays: true
  }
},
      {
        $lookup: {
          from: 'analytics_order_items',
          localField: 'skus.skuId',
          foreignField: 'skuId',
          as: 'orderItems'
        }
      },
      {
  $unwind: {
    path: '$orderItems',
    preserveNullAndEmptyArrays: true
  }
},
      {
        $lookup: {
          from: 'analytics_orders',
          localField: 'orderItems.orderId',
          foreignField: 'orderId',
          as: 'order'
        }
      },
      {
  $unwind: {
    path: '$order',
    preserveNullAndEmptyArrays: true
  }
},
      {
  $group: {
    _id: {
      productId: '$productId',
      productName: '$name'
    },
    totalQuantity: {
      $sum: { $ifNull: ['$orderItems.quantity', 0] }
    },
    totalRevenue: {
      $sum: {
        $multiply: [
          { $ifNull: ['$orderItems.quantity', 0] },
          { $ifNull: ['$orderItems.fixedPrice', 0] }
        ]
      }
    },
    orderIds: { $addToSet: '$order.orderId' }
  }
},
      { $sort: { totalRevenue: -1 } },
      {
  $project: {
    _id: 0,
    productId: '$_id.productId',
    productName: '$_id.productName',
    totalQuantity: 1,
    totalRevenue: 1,
    orderCount: {
      $size: {
        $filter: {
          input: '$orderIds',
          as: 'orderId',
          cond: { $ne: ['$$orderId', null] }
        }
      }
    }
  }
},
    ]).toArray();

    console.log('\n=== ОТЧЁТ: ПРОДАЖИ ПО ТОВАРАМ ===\n');
    console.table(report);
        // ОТЧЁТ 2: аналитика с использованием $facet
    const facetReport = await db.collection('analytics_order_items').aggregate([
      {
        $lookup: {
          from: 'analytics_orders',
          localField: 'orderId',
          foreignField: 'orderId',
          as: 'order'
        }
      },
      { $unwind: '$order' },
      {
        $lookup: {
          from: 'analytics_skus',
          localField: 'skuId',
          foreignField: 'skuId',
          as: 'sku'
        }
      },
      { $unwind: '$sku' },
      {
        $lookup: {
          from: 'analytics_products',
          localField: 'sku.productId',
          foreignField: '_id',
          as: 'product'
        }
      },
      { $unwind: '$product' },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalRevenue: {
                  $sum: { $multiply: ['$quantity', '$fixedPrice'] }
                },
                totalQuantity: { $sum: '$quantity' },
                orders: { $addToSet: '$orderId' }
              }
            },
            {
              $project: {
                _id: 0,
                totalRevenue: 1,
                totalQuantity: 1,
                orderCount: { $size: '$orders' }
              }
            }
          ],
          topProducts: [
            {
              $group: {
                _id: '$product.name',
                revenue: {
                  $sum: { $multiply: ['$quantity', '$fixedPrice'] }
                },
                quantity: { $sum: '$quantity' }
              }
            },
            { $sort: { revenue: -1 } }
          ],
          ordersByStatus: [
            {
              $group: {
                _id: {
                  orderId: '$orderId',
                  status: '$order.status'
                }
              }
            },
            {
              $group: {
                _id: '$_id.status',
                orderCount: { $sum: 1 }
              }
            }
          ]
        }
      }
    ]).toArray();

    console.log('\n=== ОТЧЁТ 2: АНАЛИТИКА $FACET ===\n');
    console.log(JSON.stringify(facetReport, null, 2));
        // ОТЧЁТ 3: покупки по покупателям
    const customerReport = await db.collection('analytics_orders').aggregate([
      {
        $lookup: {
          from: 'analytics_order_items',
          localField: 'orderId',
          foreignField: 'orderId',
          as: 'items'
        }
      },
      { $unwind: '$items' },
      {
        $lookup: {
          from: 'analytics_skus',
          localField: 'items.skuId',
          foreignField: 'skuId',
          as: 'sku'
        }
      },
      { $unwind: '$sku' },
      {
        $lookup: {
          from: 'analytics_products',
          localField: 'sku.productId',
          foreignField: '_id',
          as: 'product'
        }
      },
      { $unwind: '$product' },
      {
        $group: {
          _id: {
            customerId: '$customerId',
            customerName: '$customerName',
            orderId: '$orderId'
          },
          orderTotal: {
            $sum: {
              $multiply: ['$items.quantity', '$items.fixedPrice']
            }
          },
          products: { $addToSet: '$product.name' },
          totalQuantity: { $sum: '$items.quantity' }
        }
      },
      {
        $group: {
          _id: {
            customerId: '$_id.customerId',
            customerName: '$_id.customerName'
          },
          orderCount: { $sum: 1 },
          totalSpent: { $sum: '$orderTotal' },
          totalQuantity: { $sum: '$totalQuantity' },
          products: { $addToSet: '$products' }
        }
      },
      {
        $project: {
          _id: 0,
          customerId: '$_id.customerId',
          customerName: '$_id.customerName',
          orderCount: 1,
          totalSpent: { $round: ['$totalSpent', 2] },
          totalQuantity: 1,
          averageOrder: {
            $round: [{ $divide: ['$totalSpent', '$orderCount'] }, 2]
          },
          products: {
            $reduce: {
              input: '$products',
              initialValue: [],
              in: { $setUnion: ['$$value', '$$this'] }
            }
          }
        }
      },
      { $sort: { totalSpent: -1 } }
    ]).toArray();

    console.log('\n=== ОТЧЁТ 3: ПОКУПКИ ПО ПОКУПАТЕЛЯМ ===\n');
    console.table(customerReport);
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error('Ошибка отчёта:', error.message);
  process.exitCode = 1;
});
