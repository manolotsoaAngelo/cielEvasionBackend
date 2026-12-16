
import EbilletsService from "../../services/ebillets.js";
import UsersService from "../../services/users.js";
import OrdersService from "../../services/orders.js";

const TVA = 20;

// ======================================================
// FONCTIONS DE TRI
// ======================================================

export function tri_ebilletByDEC_Date_Byrdv(array_result = []) {
    return [...array_result].sort((a, b) => {
        const dateA = new Date(a.rdv).getTime();
        const dateB = new Date(b.rdv).getTime();

        if (dateA > dateB) return -1;
        if (dateA < dateB) return 1;
        return 0;
    });
}

export function tri_ebilletByASC_Date(array_result = []) {
    return [...array_result].sort((a, b) => {
        const dateA = new Date(a.datePriseRdvClient).getTime();
        const dateB = new Date(b.datePriseRdvClient).getTime();

        if (dateA < dateB) return -1;
        if (dateA > dateB) return 1;
        return 0;
    });
}

export function tri_ebilletByASC_ref(array_result = []) {
    return [...array_result].sort((a, b) => {
        if (a.ref < b.ref) return -1;
        if (a.ref > b.ref) return 1;
        return 0;
    });
}

export function tri_reportByASC_ref(result = []) {
    let array_result = [];
    let seen = new Set();

    for (let item of result) {
        let [prefixA] = String(item.ref || "").split("-");

        if (seen.has(prefixA)) continue;

        let array_ref = result.filter((itemB) => {
            let [prefixB] = String(itemB.ref || "").split("-");
            return prefixA === prefixB;
        });

        array_ref.sort((a, b) =>
            String(a.ref || "").localeCompare(String(b.ref || ""))
        );

        array_result = array_result.concat(array_ref);
        seen.add(prefixA);
    }

    return array_result;
}

// ======================================================
// CALCUL TVA
// ======================================================

// Calcule la TVA incluse dans un prix TTC
function calculerTaxeIncluse(montantTTC, tauxTVA = TVA) {
    const montant = Number(montantTTC) || 0;
    const taux = Number(tauxTVA) || 0;

    if (montant <= 0 || taux <= 0) return 0;

    return Number(
        (montant - montant / (1 + taux / 100)).toFixed(2)
    );
}

// Format des montants pour Wix
function creerMontantWix(montant) {
    return {
        amount: Number(montant || 0).toFixed(2),
    };
}

// Informations fiscales pour une ligne de commande
function creerTaxInfo(montantTTC, tauxTVA = TVA) {
    const montantTVA = calculerTaxeIncluse(montantTTC, tauxTVA);

    const montantHT = Number(
        (Number(montantTTC) - montantTVA).toFixed(2)
    );

    return {
        taxAmount: creerMontantWix(montantTVA),

        taxableAmount: creerMontantWix(montantHT),

        taxRate: (tauxTVA / 100).toString(),

        taxIncludedInPrice: true,

        taxBreakdown: [
            {
                taxName: `TVA (${tauxTVA} %)`,
                taxType: "Value Added Tax",
                jurisdiction: "France",
                jurisdictionType: "COUNTRY",
                rate: (tauxTVA / 100).toString(),

                taxableAmount: creerMontantWix(montantHT),

                taxAmount: creerMontantWix(montantTVA),
            },
        ],
    };
}

// Informations fiscales globales de la commande
function creerTaxInfoCommande(items, tauxTVA = TVA) {
    const totalTax = Number(
        items.reduce((total, item) => {
            return total + Number(item.tax || 0);
        }, 0).toFixed(2)
    );

    const totalHT = Number(
        items.reduce((total, item) => {
            return total + Number(item.price || 0) - Number(item.tax || 0);
        }, 0).toFixed(2)
    );

    return {
        totalTax: creerMontantWix(totalTax),

        taxBreakdown: totalTax > 0
            ? [
                {
                    taxName: `TVA (${tauxTVA} %)`,
                    taxType: "Value Added Tax",
                    jurisdiction: "France",
                    jurisdictionType: "COUNTRY",
                    rate: (tauxTVA / 100).toString(),

                    aggregatedTaxAmount: creerMontantWix(totalTax),
                },
            ]
            : [],
    };
}

// ======================================================
// CREATION COMMANDE
// ======================================================

export async function create_order_new(wixData) {

    // Récupération des informations
    const report = await EbilletsService.getByRef(wixData.data.ref);

    const address = await UsersService.getById(wixData.address._id);

    const prix_article = wixData.prix_article || {};

    const methode_paiement = wixData.methode_paiement;

    // Récupération de la commande originale
    let ref = report.ref;
    let command;

    if (report.commande) {

        command = await OrdersService.getById(report.commande);

    } else {

        const report_clone = await EbilletsService.getByidArticle(
            report.article
        );

        ref = report_clone.ref;

        command = await OrdersService.getByNumber(
            Number(ref.replace(/^[A-Za-z]/, "").split("-")[0])
        );
    }

    if (!command || !Array.isArray(command.lineItems)) {
        throw new Error("Commande Wix introuvable ou lineItems invalide.");
    }

    // Identification de la ligne de commande
    const variable_line_commande =
        command.lineItems.length > 1
            ? parseInt(ref.split("-")[1], 10) - 1
            : 0;

    if (
        variable_line_commande < 0 ||
        variable_line_commande >= command.lineItems.length
    ) {
        throw new Error("Ligne de commande introuvable : " + ref);
    }

    // Prix
    const prixProlongation = Number(prix_article.prolongation) || 0;

    const prixEr = Number(prix_article.er) || 0;

    const prix = Number(
        (prixProlongation + prixEr).toFixed(2)
    );

    // TVA 20 %
    const taxProlongation = calculerTaxeIncluse(
        prixProlongation,
        TVA
    );

    const taxEr = calculerTaxeIncluse(
        prixEr,
        TVA
    );

    const tax = Number(
        (taxProlongation + taxEr).toFixed(2)
    );

    // ==================================================
    // PAIEMENT
    // ==================================================

    delete command.paymentStatus;

    let methode;

    if (methode_paiement === "Successful") {

        command.paymentStatus = "PAID";

        methode = "Cartes de crédit/débit";

    } else {

        command.paymentStatus = "NOT_PAID";

        methode = "Offline";
    }

    // ==================================================
    // NETTOYAGE COMMANDE ORIGINALE
    // ==================================================

    delete command.number;
    delete command.cartId;
    delete command.totals;
    delete command.shippingInfo;
    delete command.billingInfo;
    delete command.buyerInfo;
    delete command.enteredBy;

    command.buyerNote = null;

    // ==================================================
    // INFORMATIONS CLIENT
    // ==================================================

    const member = await UsersService.getByEmail(address.loginEmail);

    if (!member) {
        throw new Error("Membre introuvable : " + address.loginEmail);
    }

    const hasSavedAddress =
        address.contactDetails &&
        Array.isArray(address.contactDetails.addresses) &&
        address.contactDetails.addresses.length > 0;

    const baseAddress = hasSavedAddress
        ? { ...address.contactDetails.addresses[0] }
        : {
            addressLine: "",
            city: "",
            country: "FR",
            postalCode: "",
        };

    if (!baseAddress.country) {
        baseAddress.country = "FR";
    }

    // Livraison
    command.shippingInfo = {
        email: member.loginEmail,
        lastName: member.lastName,
        firstName: member.firstName,

        shipmentDetails: {
            address: { ...baseAddress },
        },
    };

    // Facturation
    command.billingInfo = {
        email: member.loginEmail,
        paymentMethod: methode,
        lastName: member.lastName,
        firstName: member.firstName,

        address: { ...baseAddress },
    };

    // Acheteur
    command.buyerInfo = {
        email: member.loginEmail,
        lastName: member.lastName,
        firstName: member.firstName,
        id: member._id,
    };

    // Conservation de la logique existante
    if (
        command.billingInfo.address &&
        command.shippingInfo.shipmentDetails.address
    ) {
        if (
            command.billingInfo.address.country &&
            command.shippingInfo.shipmentDetails.address.country
        ) {
            delete command.billingInfo.address.country;

            delete command.shippingInfo.shipmentDetails.address.country;
        }
    }

    // ==================================================
    // TOTAUX
    // ==================================================

    command.totals = {
        subtotal: Number((prix - tax).toFixed(2)),

        total: Number(prix.toFixed(2)),

        tax: Number(tax.toFixed(2)),
    };

    // Indique que les prix comprennent la TVA
    command.taxIncludedInPrices = true;

    // ==================================================
    // CREATION DES LIGNES
    // ==================================================

    const items = [];

    // --------------------------------------------------
    // PROLONGATION
    // --------------------------------------------------

    if (prixProlongation > 0) {

        const line_prolongation = {

            weight: 0,

            name:
                "Prolongation : +12 mois supplémentaires e-Billet n° " +
                report.ref,

            quantity: 1,

            sku: "",

            lineItemType: "PHYSICAL",

            tax: taxProlongation,

            // Informations TVA Wix
            taxInfo: creerTaxInfo(prixProlongation, TVA),

            price: prixProlongation,

            translatedName:
                "Prolongation : +12 mois supplémentaires e-Billet n° " +
                report.ref,

            totalPrice: prixProlongation,

            priceData: {
                price: prixProlongation,
                totalPrice: prixProlongation,
                taxIncludedInPrice: true,
            },

            taxIncludedInPrice: true,

            productId: "59925db5-99be-3797-15df-9aaca85334ba",

            mediaItem: {
                altText: null,

                id: "5192e0_967c61eadc7d409eae2be1cffde6c6df~mv2.jpg",

                src:
                    "wix:image://v1/5192e0_967c61eadc7d409eae2be1cffde6c6df~mv2.jpg/file.jpg#originWidth=400&originHeight=300",

                type: "IMAGE",
            },

            discount: 0,
        };

        items.push(line_prolongation);

        report.prolonge = true;
    }

    // --------------------------------------------------
    // GARANTIE ECHANGES ET REPORT
    // --------------------------------------------------

    if (prixEr > 0) {

        const line_ER = {

            weight: 0,

            name:
                "La Garantie : Échanges et Report e-Billet n° " +
                report.ref,

            quantity: 1,

            sku: "",

            lineItemType: "PHYSICAL",

            tax: taxEr,

            // Informations TVA Wix
            taxInfo: creerTaxInfo(prixEr, TVA),

            price: prixEr,

            translatedName:
                "La Garantie : Échanges et Report e-Billet n° " +
                report.ref,

            totalPrice: prixEr,

            priceData: {
                price: prixEr,
                totalPrice: prixEr,
                taxIncludedInPrice: true,
            },

            taxIncludedInPrice: true,

            productId: "ec1c5528-c66a-1cd1-357f-98724fc56788",

            mediaItem: {
                altText: null,

                id: "5192e0_dbe6b39e57ff46778c3f744c55f5da47~mv2.jpg",

                src:
                    "wix:image://v1/5192e0_dbe6b39e57ff46778c3f744c55f5da47~mv2.jpg/file.jpg#originWidth=3000&originHeight=1875",

                type: "IMAGE",
            },

            discount: 0,
        };

        items.push(line_ER);

        report.nb_er = (Number(report.nb_er) || 0) + 1;

        report.souscription = true;
    }

    // ==================================================
    // VERIFICATION DES LIGNES
    // ==================================================

    if (items.length === 0) {
        throw new Error("Aucun article à ajouter à la commande.");
    }

    // ==================================================
    // INFORMATIONS FISCALES GLOBALES WIX
    // ==================================================

    command.taxInfo = creerTaxInfoCommande(items, TVA);

    // ==================================================
    // MISE A JOUR E-BILLET
    // ==================================================

    delete command.lineItems;

    await EbilletsService.updateEbillet(report);

    // Nouvelles lignes de commande
    command.lineItems = items;

    // ==================================================
    // CREATION COMMANDE WIX
    // ==================================================

    return await OrdersService.insert(command);
}
