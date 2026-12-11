<template>
  <ion-header>
    <ion-toolbar>
      <ion-buttons slot="start">
        <ion-button @click="closeModal()">
          <ion-icon slot="icon-only" :icon="closeOutline" />
        </ion-button>
      </ion-buttons>
      <ion-title>{{ translate("Adjust inventory") }}</ion-title>
    </ion-toolbar>
  </ion-header>

  <ion-content>
    <ion-item lines="none">
      <ion-select v-model="selectedVarianceReason" :label="translate('Reason')" label-placement="fixed" placeholder="Select" interface="popover">
        <ion-select-option v-for="reason in varianceReasons" :key="reason.value" :value="reason.value">
          {{ translate(reason.label) }}
        </ion-select-option>
      </ion-select>
    </ion-item>

    <ion-segment :value="varianceAction" @ionChange="varianceAction = ($event.detail.value as any)">
      <ion-segment-button value="ADD">
        <ion-label>{{ translate("Add") }}</ion-label>
      </ion-segment-button>
      <ion-segment-button value="REMOVE">
        <ion-label>{{ translate("Remove") }}</ion-label>
      </ion-segment-button>
    </ion-segment>

    <ion-item>
      <ion-input type="number" min="0" inputmode="numeric" v-model="variance" placeholder="Enter variance" :label="'Variance'"></ion-input>
    </ion-item>
  </ion-content>

  <ion-fab vertical="bottom" horizontal="end" slot="fixed">
    <ion-fab-button :disabled="!selectedVarianceReason" @click="updateInventory()">
      <ion-icon :icon="saveOutline" />
    </ion-fab-button>
  </ion-fab>
</template>

<script setup lang="ts">
import { IonButton, IonButtons, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonInput, IonSegment, IonSegmentButton, IonSelect, IonSelectOption, IonTitle, IonToolbar, modalController } from "@ionic/vue";
import { closeOutline, saveOutline } from "ionicons/icons";
import { api, commonUtil, logger, translate } from '@common';
import { onMounted, ref } from "vue";
import { useInventory } from "@/composables/useInventory";
import { useUserStore } from "@/store/userStore";

const { fetchInventoryReasons } = useInventory();
const props = defineProps(["selectedProducts", "selectedFacility", "currentConfig"])

const variance = ref(0) as any;
const varianceAction = ref("ADD")
const varianceReasons = ref<Array<any>>([]);
const selectedVarianceReason = ref("")

function closeModal() {
  modalController.dismiss();
}

onMounted(async () => {
  try {
    const reasons = await fetchInventoryReasons("variance");
    varianceReasons.value = reasons.map(reason => ({ label: reason.description || reason.enumId, value: reason.enumId }));
  } catch (error) {
    logger.error("Could not load variance reasons", error);
    commonUtil.showToast(translate("Could not load variance reasons."));
  }
});

async function updateInventory() {
  if (!selectedVarianceReason.value) {
    commonUtil.showToast(translate("Please select a variance reason."));
    return;
  }
  try {
    const reasonEnumId = selectedVarianceReason.value;
    const varianceList = props.selectedProducts
      .map((item: any) => {
        return {
          inventoryItemId: props.currentConfig?.inventoryItemId ?? item.inventoryItemId,
          productId: item.productId,
          facilityId: props.selectedFacility,
          reasonEnumId,
          quantity: varianceAction.value === "REMOVE" ? variance.value * (-1) : variance.value,
          comments: "Variance Logged from Order Routing App inventory screen"
        };
      });

    const response = await api({
      url: "inventory-cycle-count/recordVariance",
      method: "POST",
      data: {
        partyId: useUserStore().current?.partyId || "",
        varianceList
      }
    });
    if (commonUtil.hasError(response)) throw response;

    commonUtil.showToast(translate("Variance logged successfully."));
    modalController.dismiss({ updated: true })
  } catch (error) {
    const serverError = commonUtil.getErrorMessage(error);
    logger.error("Error logging variance:", error);
    commonUtil.showToast(`${translate("Failed to log variance. Please try again.")} ${serverError}`);
  }
}
</script>
