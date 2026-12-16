import EbilletsService from "../../services/ebillets.js";
import UsersService from "../../services/users.js";
import OrdersService from "../../services/orders.js";
import PartenairesService from "../../services/partenaires.js";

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

function calculerTaxeIncluse(montantTTC, tauxTVA) {
    const montant = Number(montantTTC) || 0;
    const taux = Number(tauxTVA) || 0;
    const taxe = montant - montant / (1 + taux / 100);
    return parseFloat(taxe.toFixed(2));
}

export async function create_order_new(wixData) {
    const report = await EbilletsService.getByRef(wixData.data.ref);
    const address = await UsersService.getById(wixData.address._id);
    const prix_article = wixData.prix_article || {};
    const methode_paiement = wixData.methode_paiement;

    let ref = report.ref;
    let command;

    if (report.commande) {
        command = await OrdersService.getById(report.commande);
    } else {
        const report_clone = await EbilletsService.getByidArticle(report.article);
        ref = report_clone.ref;
        command = await OrdersService.getByNumber(
            Number(ref.replace(/^[A-Za-z]/, "").split("-")[0])
        );
    }

    const variable_line_commande =
        command.lineItems.length > 1 ? parseInt(ref.split("-")[1], 10) - 1 : 0;

    const prixProlongation = Number(prix_article.prolongation) || 0;
    const prixEr = Number(prix_article.er) || 0;
    const prix = prixProlongation + prixEr;

    // Taux TVA à 20 %
    const TVA = 20;
    const tax = calculerTaxeIncluse(prix, TVA);

    delete command.paymentStatus;
    let methode;
    if (methode_paiement === "Successful") {
        command.paymentStatus = "PAID";
        methode = "Cartes de crédit/débit";
    } else {
        command.paymentStatus = "NOT_PAID";
        methode = "Offline";
    }

    delete command.number;
    delete command.cartId;
    delete command.totals;
    delete command.shippingInfo;
    delete command.billingInfo;
    delete command.buyerInfo;
    delete command.enteredBy;
    command.buyerNote = null;

    const member = await UsersService.getByEmail(address.loginEmail);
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

    command.shippingInfo = {
        email: member.loginEmail,
        lastName: member.lastName,
        firstName: member.firstName,
        shipmentDetails: {
            address: { ...baseAddress },
        },
    };

    command.billingInfo = {
        email: member.loginEmail,
        paymentMethod: methode,
        lastName: member.lastName,
        firstName: member.firstName,
        address: { ...baseAddress },
    };

    command.buyerInfo = {
        email: member.loginEmail,
        lastName: member.lastName,
        firstName: member.firstName,
        id: member._id,
    };

    command.totals = {
        subtotal: parseFloat((prix - tax).toFixed(2)),
        total: parseFloat(prix.toFixed(2)),
        tax: parseFloat(tax.toFixed(2)),
    };

    const items = [];

    if (prixProlongation > 0) {
        const taxProlongation = calculerTaxeIncluse(prixProlongation, TVA);
        items.push({
            weight: 0,
            name: `Prolongation : +12 mois supplémentaires e-Billet n° ${report.ref}`,
            quantity: 1,
            taxInfo: {
                taxName: "VAT",       // the tax label shown on the order
                taxRate: "0.20",      // 20% as decimal
                taxableAmount: { amount: "100.00" },
                taxIncludedInPrice: false
            },
            sku: "",
            lineItemType: "PHYSICAL",
            tax: taxProlongation,
            price: prixProlongation,
            translatedName: `Prolongation : +12 mois supplémentaires e-Billet n° ${report.ref}`,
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
                src: "wix:image://v1/5192e0_967c61eadc7d409eae2be1cffde6c6df~mv2.jpg/file.jpg#originWidth=400&originHeight=300",
                type: "IMAGE",
            },
            discount: 0,
        });
        report.prolonge = true;
    }

    if (prixEr > 0) {
        const taxEr = calculerTaxeIncluse(prixEr, TVA);
        items.push({
            weight: 0,
            name: `La Garantie : Échanges et Report e-Billet n° ${report.ref}`,
            quantity: 1,
            taxInfo: {
                taxName: "VAT",       // the tax label shown on the order
                taxRate: "0.20",      // 20% as decimal
                taxableAmount: { amount: "100.00" },
                taxIncludedInPrice: false
            },
            sku: "",
            lineItemType: "PHYSICAL",
            tax: taxEr,
            price: prixEr,
            translatedName: `La Garantie : Échanges et Report e-Billet n° ${report.ref}`,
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
                src: "wix:image://v1/5192e0_dbe6b39e57ff46778c3f744c55f5da47~mv2.jpg/file.jpg#originWidth=3000&originHeight=1875",
                type: "IMAGE",
            },
            discount: 0,
        });
        report.nb_er = (Number(report.nb_er) || 0) + 1;
        report.souscription = true;
    }

    delete command.lineItems;
    await EbilletsService.updateEbillet(report);
    command.lineItems = items;

    return await OrdersService.insert(command);
}