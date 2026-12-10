import { defineStore } from 'pinia'
import { logger, commonUtil, api, useSolrSearch } from "@common"

export const productStore = defineStore('product', {
  state: () => {
    return {
      products: {} as any,
      stock: {} as any
    }
  },
  getters: {
    getProducts(state) {
      return state.products
    },
    getProductById: (state) => (id: string) => {
      return state.products[id] || {}
    },
    getProductStock: (state) => (productId: string, facilityId: string) => {
      return state.stock[productId] ? state.stock[productId][facilityId] ? state.stock[productId][facilityId] : {} : {}
    },
  },
  actions: {
    async fetchProducts(productIds: Array<any>) {
      const cachedProductIds = Object.keys(this.products);
      const productIdFilter= productIds.reduce((filter: string, productId: any) => {
        if (cachedProductIds.includes(productId)) {
          return filter;
        } else {
          if (filter !== '') filter += ' OR '
          return filter += productId;
        }
      }, '');
  
      if (productIdFilter === '') return;
  
      try {
        const resp = await useSolrSearch().runSolrQuery({
          json: {
            params: { rows: productIds.length, start: 0 },
            query: "*:*",
            filter: 'docType: PRODUCT AND productId: (' + productIdFilter + ')'
          }
        })
        if(resp.data.response && !commonUtil.hasError(resp)) {
          const products = resp.data.response.docs.reduce((products: any, product: any) => {
            products[product.productId] = product
            return products;
          }, {});
          if(resp.data) this.products = { ...this.products, ...products };
        } else {
          throw resp.data;
        }
      } catch(err) {
        logger.error("Failed to fetch product information", err)
      }
    },
    async fetchStock(shipGroup: Array<any>) {
      if(!shipGroup?.length) {return;}
      const facilityId = shipGroup[0].facilityId
      const productIds = [...new Set(shipGroup.map((item: any) => item.productId))]
        .filter((productId: any) => productId && !this.stock[productId]?.[facilityId])

      if(!facilityId || !productIds.length) {return;}

      try {
        // One row per product at the facility, with the InventoryItem totals (0 when it has none)
        const resp: any = await api({
          url: "oms/productFacilities/inventory",
          method: "GET",
          params: { facilityId, productId: productIds.join(","), productId_op: "in", pageSize: productIds.length, pageIndex: 0 }
        });
        if(commonUtil.hasError(resp)) {throw resp.data;}

        const rows = Array.isArray(resp.data) ? resp.data : []
        productIds.forEach((productId: any) => {
          const row = rows.find((row: any) => row.productId === productId)
          this.stock[productId] = {
            ...this.stock[productId],
            [facilityId]: {
              availableToPromiseTotal: row?.availableToPromise ?? 0,
              quantityOnHandTotal: row?.quantityOnHand ?? 0
            }
          }
        })
      } catch (err) {
        logger.error("Failed to fetch product stock", err)
      }
    },
    async clearProductState() {
      this.products = {};
    }
  },
  persist: true
})
