import { api, commonUtil, logger, useSolrSearch } from "@common";
import { useAtpProductStore } from "@/store/atpProductStore";

/**
 * Solr-backed product lookups for the ProductFacility-first inventory list.
 *
 * The list is driven by the ProductFacility entity, which carries only productId — names, SKUs and
 * images come from Solr afterwards. Product *search* also lives here: users pick a style (a virtual
 * product) and then its variants, rather than the list itself being a product search.
 *
 * Routed through the shared useSolrSearch composable rather than the product store's searchProducts
 * call, because that one posts to the OFBiz-only `searchProducts` path and 404s against Moqui.
 */

export interface ProductSummary {
  productId: string;
  productName?: string;
  parentProductName?: string;
  title?: string;
  sku?: string;
  mainImageUrl?: string;
  groupId?: string;
  productFeatures?: string[];
  internalName?: string;
  goodIdentifications?: any[];
}

interface ProductAssociation {
  productId: string;
  productIdTo: string;
  productAssocTypeId: string;
}

// Solr rejects very long boolean clauses; enrich in batches well under the default maxBooleanClauses.
const ENRICH_BATCH_SIZE = 200;

function toSummary(doc: any): ProductSummary {
  return {
    productId: doc.productId,
    productName: doc.productName,
    parentProductName: doc.parentProductName,
    title: doc.title,
    sku: doc.sku,
    mainImageUrl: doc.mainImageUrl,
    groupId: doc.groupId,
    productFeatures: doc.productFeatures,
    internalName: doc.internalName,
    goodIdentifications: doc.goodIdentifications
  };
}

function docsOf(resp: any): any[] {
  return resp?.data?.response?.docs ?? [];
}

function numFoundOf(resp: any): number {
  return resp?.data?.response?.numFound ?? 0;
}

// Identifiers are exact values, not Solr syntax. Quotes preserve spaces and colons.
function quoteIdentifier(value: string): string {
  return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

export function useProductSearch() {
  const { runSolrQuery } = useSolrSearch();

  /**
   * Restrict a product query to the selected store.
   *
   * Membership comes from the ProductStoreProduct entity, which the indexer folds into the PRODUCT
   * document as productStoreIds. Without this the modal searches the whole catalogue and offers
   * products belonging to another store entirely.
   *
   * Yields no clause when no store is selected yet, so an early search still returns something
   * rather than silently matching nothing.
   */
  function storeScope(): string[] {
    const productStoreId = useAtpProductStore().currentProductStore?.productStoreId;

    return productStoreId ? [`productStoreIds:${quoteIdentifier(productStoreId)}`] : [];
  }

  function query(filter: string[], params: Record<string, any>) {
    return runSolrQuery({
      json: {
        query: "*:*",
        filter,
        params,
        collection: "enterpriseSearch"
      }
    });
  }

  /** Fetch display details for the productIds on the current page, keyed by productId. */
  async function fetchProductSummaries(productIds: string[]): Promise<Record<string, ProductSummary>> {
    const unique = [...new Set(productIds.filter(Boolean))];
    if(!unique.length) {return {};}

    const summaries: Record<string, ProductSummary> = {};
    for(let i = 0; i < unique.length; i += ENRICH_BATCH_SIZE) {
      const batch = unique.slice(i, i + ENRICH_BATCH_SIZE);
      try {
        const resp = await query(
          ["docType:PRODUCT", `productId:(${batch.map(quoteIdentifier).join(" OR ")})`],
          { rows: batch.length }
        );
        docsOf(resp).forEach((doc: any) => {
          if(doc?.productId) {summaries[doc.productId] = toSummary(doc);}
        });
      } catch (err) {
        // A failed enrichment must not blank the list — rows still render from their entity data.
        logger.error("Failed to enrich products from Solr", err);
      }
    }

    return summaries;
  }

  // Fields a retailer might actually type: a style name, a variant SKU or barcode, an internal name,
  // or a bare productId off a label.
  const KEYWORD_FIELDS = "productId productName internalName sku upc goodIdentifications parentProductName groupName keywordSearchText";

  /**
   * Search styles for the product-search modal.
   *
   * The results are always styles, but the *match* is not restricted to them: searching only
   * isVirtual documents means a variant SKU, barcode or productId finds nothing, which is exactly
   * what a retailer reaches for first. So the query runs across every product document and each hit
   * is collapsed to its style — groupId, which on a style is its own productId — then deduped so the
   * modal still lists one row per style.
   */
  async function searchStyles(keyword: string, { pageIndex = 0, pageSize = 25 } = {}) {
    const trimmed = keyword?.trim();

    // Without a keyword there is nothing to collapse, so list styles directly and page accurately.
    if(!trimmed) {
      try {
        const resp = await query(
          ["docType:PRODUCT", "isVirtual:true", ...storeScope()],
          { rows: pageSize, start: pageIndex * pageSize, sort: "productId asc" }
        );

        return { styles: docsOf(resp).map(toSummary), total: numFoundOf(resp) };
      } catch (err) {
        logger.error("Failed to list product styles", err);
        throw err;
      }
    }

    try {
      const resp = await runSolrQuery({
        json: {
          query: `${trimmed}*`,
          filter: ["docType:PRODUCT", ...storeScope()],
          params: {
            rows: pageSize,
            start: pageIndex * pageSize,
            sort: "score desc, productId asc",
            group: true,
            "group.field": "groupId",
            "group.ngroups": true,
            "group.limit": 1,
            defType: "edismax",
            qf: KEYWORD_FIELDS,
            fl: "productId,groupId"
          },
          collection: "enterpriseSearch"
        }
      });

      // Use standard grouping: OMS groupId is SortableTextField, not a collapse-compatible StrField.
      const grouped = resp?.data?.grouped?.groupId;
      const styleIds: string[] = [];
      (grouped?.groups || []).forEach((group: any) => {
        const doc = group.doclist?.docs?.[0];
        const styleId = doc?.groupId || doc?.productId;
        if(styleId && !styleIds.includes(styleId)) {styleIds.push(styleId);}
      });

      const pageIds = styleIds;
      if(!pageIds.length) {return { styles: [], total: grouped?.ngroups ?? 0 };}

      const summaries = await fetchProductSummaries(pageIds);

      return {
        styles: pageIds.map((id) => summaries[id] || { productId: id }),
        total: grouped.ngroups
      };
    } catch (err) {
      logger.error("Failed to search product styles", err);
      throw err;
    }
  }

  /** Use the selected parent's active OMS links. A shared variant's indexed groupId can point to another store's parent. */
  async function fetchVariants(productId: string): Promise<ProductSummary[]> {
    if(!productId) {return [];}
    const scope = storeScope();

    try {
      const resp = await api({ url: `oms/products/${encodeURIComponent(productId)}/associations`, method: "get" });
      const associations: ProductAssociation[] = resp.data?.associations;
      if(commonUtil.hasError(resp) || !Array.isArray(associations)) {
        throw new Error("Failed to load active product associations");
      }

      const variantIds = [...new Set(associations
        .filter(assoc => assoc.productId === productId && assoc.productAssocTypeId === "PRODUCT_VARIANT" && assoc.productIdTo)
        .map(assoc => assoc.productIdTo))].sort();

      const variants: ProductSummary[] = [];
      for(let i = 0; i < variantIds.length; i += ENRICH_BATCH_SIZE) {
        const batch = variantIds.slice(i, i + ENRICH_BATCH_SIZE);
        const products = await query(
          ["docType:PRODUCT", ...scope, `productId:(${batch.map(quoteIdentifier).join(" OR ")})`],
          { rows: batch.length, sort: "productId asc" }
        );
        variants.push(...docsOf(products).map(toSummary));
      }

      return variants;
    } catch (err) {
      logger.error("Failed to fetch product variants", err);
      throw err;
    }
  }

  return { fetchProductSummaries, fetchVariants, searchStyles };
}
