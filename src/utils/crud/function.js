import EbilletsService from "../../services/ebillets.js";
import UsersService from "../../services/users.js";
import OrdersService from "../../services/orders.js";

const TVA = 20;

const timestamp = (value) => new Date(value).getTime() || 0; // date invalide => 0
const arrondi = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const calculTVA = (prixTTC) => arrondi(prixTTC - prixTTC / (1 + TVA / 100));

// Tri par date de rendez-vous, de la plus ancienne à la plus récente
export function tri_ebilletByDEC_Date_Byrdv(array_result) {
    return [...array_result].sort((a, b) => timestamp(a.rdv) - timestamp(b.rdv));
}

// Tri par date de prise de rendez-vous, de la plus récente à la plus ancienne
export function tri_ebilletByASC_Date(array_result) {
    return [...array_result].sort(
        (a, b) => timestamp(b.datePriseRdvClient) - timestamp(a.datePriseRdvClient)
    );
}

// Modifie le tableau reçu (comportement d'origine conservé)
export function tri_ebilletByASC_ref(array_result) {
    return array_result.sort((a, b) =>
        a.ref.localeCompare(b.ref, undefined, { numeric: true })
    );
}

// Regroupe par préfixe (ordre de première apparition), puis trie chaque groupe
export function tri_reportByASC_ref(result) {
    const groupes = new Map();
    for (const item of result) {
        const [prefix] = item.ref.split("-");
        if (!groupes.has(prefix)) groupes.set(prefix, []);
        groupes.get(prefix).push(item);
    }
    return [...groupes.values()].flatMap((groupe) => tri_ebilletByASC_ref(groupe));
}

// Format de montant Wix (remplacez-le par votre montantWix s'il diffère)
const montantWix = (value) => ({ amount: arrondi(value).toFixed(2) });

const WIX_STORES_APP_ID = "215238eb-22a5-4c36-9e7b-e7c08025e04e";
const TAX_RATE = (TVA / 100).toFixed(2); // "0.20"

const ventilation = (ht, tva) => ({
    taxName: "TVA",
    taxType: "VAT",
    rate: TAX_RATE,
    taxableAmount: montantWix(ht),
    taxAmount: montantWix(tva),
});

function creerLigne({ nom, prixTTC, productId, imageId, width, height }) {
    const tva = calculTVA(prixTTC);
    const ht = arrondi(prixTTC - tva);

    return {
        productName: { original: nom, translated: nom },
        catalogReference: { catalogItemId: productId, appId: WIX_STORES_APP_ID },
        image: {
            id: imageId,
            url: `wix:image://v1/${imageId}/file.jpg#originWidth=${width}&originHeight=${height}`,
            width,
            height,
        },
        itemType: { preset: "PHYSICAL" },
        quantity: 1,
        price: montantWix(prixTTC),
        totalPriceBeforeTax: montantWix(ht),
        totalPriceAfterTax: montantWix(prixTTC),
        taxDetails: {
            taxableAmount: montantWix(ht),
            taxRate: TAX_RATE,
            totalTax: montantWix(tva),
            rateBreakdown: [ventilation(ht, tva)],
        },
        taxInfo: {
            taxRate: TAX_RATE,
            taxableAmount: montantWix(ht),
            taxAmount: montantWix(tva),
            taxIncludedInPrice: true,
            taxBreakdown: [ventilation(ht, tva)],
        },
        paymentOption: "FULL_PAYMENT_OFFLINE",
        physicalProperties: { sku: "", weight: 0, shippable: false },
        descriptionLines: [],
    };
}

export async function create_order_new(wixData) {
    const prixProlongation = arrondi(Number(wixData.prix_article?.prolongation) || 0);
    const prixER = arrondi(Number(wixData.prix_article?.er) || 0);
    if (prixProlongation <= 0 && prixER <= 0) {
        throw new Error("Aucun article à facturer");
    }

    const report = await EbilletsService.getByRef(wixData.data.ref);
    if (!report) throw new Error(`e-Billet introuvable : ${wixData.data.ref}`);

    const address = await UsersService.getById(wixData.address._id);
    if (!address) throw new Error("Client introuvable");

    const member = await UsersService.getByEmail(address.loginEmail);
    if (!member) throw new Error(`Membre introuvable : ${address.loginEmail}`);

    const lineItems = [];
    const prix = [];

    if (prixProlongation > 0) {
        lineItems.push(creerLigne({
            nom: `Prolongation : +12 mois supplémentaires e-Billet n° ${report.ref}`,
            prixTTC: prixProlongation,
            productId: "59925db5-99be-3797-15df-9aaca85334ba",
            imageId: "5192e0_967c61eadc7d409eae2be1cffde6c6df~mv2.jpg",
            width: 400,
            height: 300,
        }));
        prix.push(prixProlongation);
        report.prolonge = true;
    }

    if (prixER > 0) {
        lineItems.push(creerLigne({
            nom: `La Garantie : Échanges et Report e-Billet n° ${report.ref}`,
            prixTTC: prixER,
            productId: "ec1c5528-c66a-1cd1-357f-98724fc56788",
            imageId: "5192e0_dbe6b39e57ff46778c3f744c55f5da47~mv2.jpg",
            width: 3000,
            height: 1875,
        }));
        prix.push(prixER);
        report.nb_er = (Number(report.nb_er) || 0) + 1;
        report.souscription = true;
    }

    const total = arrondi(prix.reduce((somme, p) => somme + p, 0));
    const tva = arrondi(prix.reduce((somme, p) => somme + calculTVA(p), 0));
    const ht = arrondi(total - tva);

    const adresse = address.contactDetails?.addresses?.[0];
    const phone = address.contactDetails?.phones?.[0];

    const fullOrder = {
        status: "APPROVED",
        channelInfo: { type: "WEB" },
        paymentStatus: wixData.methode_paiement === "Successful" ? "PAID" : "NOT_PAID",
        currency: "EUR",
        weightUnit: "KG",
        buyerLanguage: "fr",
        taxIncludedInPrices: true,
        buyerInfo: { email: member.loginEmail, memberId: member._id },
        billingInfo: {
            address: {
                city: adresse?.city || "",
                country: "FR",
                addressLine: adresse?.addressLine || "",
                postalCode: adresse?.postalCode || "",
            },
            contactDetails: {
                firstName: member.firstName || "",
                lastName: member.lastName || "",
                ...(phone && { phone }),
            },
        },
        priceSummary: {
            subtotal: montantWix(ht),
            shipping: montantWix(0),
            tax: montantWix(tva),
            discount: montantWix(0),
            total: montantWix(total),
            totalAdditionalFees: montantWix(0),
        },
        taxInfo: {
            totalTax: montantWix(tva),
            taxBreakdown: [{
                taxName: "TVA",
                taxType: "VAT",
                rate: TAX_RATE,
                aggregatedTaxAmount: montantWix(tva),
            }],
        },
        lineItems,
    };

    // L'e-Billet n'est mis à jour qu'après la création réussie de la commande
    const nouvelleCommande = await OrdersService.insert(fullOrder);
    await EbilletsService.updateEbillet(report);

    return nouvelleCommande;
}