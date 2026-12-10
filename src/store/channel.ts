import { api, commonUtil, logger } from "@common"
import { defineStore } from "pinia"

import { useAtpProductStore } from "@/store/atpProductStore"

export interface ChannelState {
  inventoryChannels: any[];
}

export const useChannelStore = defineStore("channel", {
  state: (): ChannelState => ({
    inventoryChannels: [],
  }),
  getters: {
    getInventoryChannels: (state) => state.inventoryChannels,
  },
  actions: {
    async fetchInventoryChannels() {
      const productStore = useAtpProductStore()
      let inventoryChannels = [] as any
      try {
        const resp = await api({
          url: `admin/productStores/${productStore.currentProductStore.productStoreId}/facilityGroups`,
          method: "GET",
          params: { facilityGroupTypeId: "CHANNEL_FAC_GROUP", productStoreId: productStore.currentProductStore.productStoreId, pageNoLimit: true }
        }) as any;
        if(!commonUtil.hasError(resp)) {
          inventoryChannels = resp?.data;
        } else {
          throw resp.data
        }
      } catch (err: any) {
        logger.error(err)
      }
      this.inventoryChannels = inventoryChannels;
      await this.fetchGroupFacilities()
    },
    async fetchGroupFacilities(facilityGroupId?: string) {
      const groups = JSON.parse(JSON.stringify(this.inventoryChannels))
      if(facilityGroupId) {
        try {
          const resp = await api({
            url: `admin/facilityGroups/${facilityGroupId}/facilities`,
            method: "GET",
            params: { facilityGroupId, pageNoLimit: true }
          }) as any;
          if(!commonUtil.hasError(resp)) {
            const currentGroup = groups.find((group: any) => group.facilityGroupId === facilityGroupId)
            const configFacilities = resp.data.filter((facility: any) => facility.facilityTypeId === "CONFIGURATION")
            currentGroup.selectedConfigFacility = configFacilities.length === 1 ? configFacilities[0] : undefined
            currentGroup.facilityMembershipLoadState = configFacilities.length > 1 ? "ambiguous" : "loaded"
            currentGroup.selectedFacilities = await resp.data.filter((facility: any) => facility.parentFacilityTypeId !== "VIRTUAL_FACILITY" && facility.facilityTypeId !== "VIRTUAL_FACILITY")
          } else {
            throw resp.data
          }
        } catch (err: any) {
          const currentGroup = groups.find((group: any) => group.facilityGroupId === facilityGroupId)
          if(currentGroup) {currentGroup.facilityMembershipLoadState = "error"}
          logger.error(err)
        }
      } else {
        await Promise.allSettled(groups.map(async (group: any) => {
          try {
            const resp = await api({
              url: `admin/facilityGroups/${group.facilityGroupId}/facilities`,
              method: "GET",
              params: { facilityGroupId: group.facilityGroupId, pageNoLimit: true }
            }) as any;
            if(!commonUtil.hasError(resp)) {
              const configFacilities = resp.data.filter((facility: any) => facility.facilityTypeId === "CONFIGURATION")
              group.selectedConfigFacility = configFacilities.length === 1 ? configFacilities[0] : undefined
              group.facilityMembershipLoadState = configFacilities.length > 1 ? "ambiguous" : "loaded"
              group.selectedFacilities = await resp.data.filter((facility: any) => (facility.parentFacilityTypeId !== "VIRTUAL_FACILITY" && facility.facilityTypeId !== "VIRTUAL_FACILITY"))
            } else {
              throw resp.data
            }
          } catch (err: any) {
            group.facilityMembershipLoadState = "error"
            logger.error(err)
          }
        }))
      }
      this.inventoryChannels = groups;
    },
    updateGroup(payload: any) {
      const groups = JSON.parse(JSON.stringify(this.inventoryChannels))
      const selectedGroup = groups.find((group: any) => group.facilityGroupId === payload.facilityGroupId)
      if(selectedGroup) {
        selectedGroup.facilityGroupName = payload.facilityGroupName
        selectedGroup.description = payload.description
      }
      this.inventoryChannels = groups;
    },
    clearChannelState() {
      this.inventoryChannels = [];
    },
    async createFacility(payload: any) {
      return await api({
        url: "admin/facilities",
        method: "POST",
        data: payload
      });
    },
    async createFacilityGroup(payload: any) {
      return await api({
        url: "admin/facilityGroups",
        method: "POST",
        data: payload
      });
    },
    async updateFacilityAssociationWithGroup(payload: any) {
      return await api({
        url: `admin/facilityGroups/${payload.facilityGroupId}/facilities/${payload.facilityId}/association`,
        method: "POST",
        data: payload
      });
    },
    async updateFacilityAssociationWithProductStore(payload: any) {
      return await api({
        url: `admin/productStores/${payload.productStoreId}/facilities/${payload.facilityId}/association`,
        method: "POST",
        data: payload
      });
    },
    async updateGroupAssociationWithProductStore(payload: any) {
      return await api({
        url: `admin/productStores/${payload.productStoreId}/facilityGroups/${payload.facilityGroupId}/association`,
        method: "POST",
        data: payload
      });
    },
    async updateGroupApi(payload: any) {
      return await api({
        url: `admin/facilityGroups/${payload.facilityGroupId}`,
        method: "PUT",
        params: payload
      });
    }
  }
})
