import EbilletsService from "../../services/ebillets.js";
import UsersService from "../../services/users.js";
import OrdersService from "../../services/orders.js";

const TVA = 20;

const timestamp = (value) => new Date(value).getTime() || 0; // date invalide => 0
const arrondi = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const montantTVA = (prixTTC) => arrondi(prixTTC - prixTTC / (1 + TVA / 100));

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

async function trouverCommande(report) {
    if (report.commande) {
        return OrdersService.getById(report.commande);
    }
    const report_clone = await EbilletsService.getByidArticle(report.article);
    if (!report_clone) {
        throw new Error(`e-Billet d'origine introuvable (article ${report.article})`);
    }
    const numero = Number(report_clone.ref.replace(/^[A-Za-z]+/, "").split("-")[0]);
    if (!Number.isInteger(numero) || numero <= 0) {
        throw new Error(`Numéro de commande illisible dans la référence ${report_clone.ref}`);
    }
    return OrdersService.getByNumber(numero);
}

function creerLigne({ name, prix, productId, imageId, taille }) {
    return {
        weight: 0,
        name,
        quantity: 1,
        sku: "",
        lineItemType: "PHYSICAL",
        tax: montantTVA(prix),
        price: prix,
        translatedName: name,
        totalPrice: prix,
        priceData: { price: prix, totalPrice: prix, taxIncludedInPrice: true },
        taxIncludedInPrice: true,
        productId,
        mediaItem: {
            altText: null,
            id: imageId,
            src: `wix:image://v1/${imageId}/file.jpg#${taille}`,
            type: "IMAGE",
        },
        discount: 0,
    };
}

export async function create_order_new(wixData) {
    const prixProlongation = Number(wixData.prix_article?.prolongation) || 0;
    const prixER = Number(wixData.prix_article?.er) || 0;
    if (prixProlongation <= 0 && prixER <= 0) {
        throw new Error("Aucun article à facturer");
    }

    const report = await EbilletsService.getByRef(wixData.data.ref);
    if (!report) throw new Error(`e-Billet introuvable : ${wixData.data.ref}`);

    const address = await UsersService.getById(wixData.address._id);
    if (!address) throw new Error("Client introuvable");

    const member = await UsersService.getByEmail(address.loginEmail);
    if (!member) throw new Error(`Membre introuvable : ${address.loginEmail}`);

    const commandeOrigine = await trouverCommande(report);
    if (!commandeOrigine) throw new Error("Commande d'origine introuvable");

    // Copie sans les champs système / lecture seule
    const command = { ...commandeOrigine };
    [
        "_id", "_owner", "_createdDate", "_updatedDate", "_dateCreated",
        "activities", "fulfillments", "fulfillmentStatus", "refunds", "number",
        "cartId", "enteredBy", "taxInfo", "taxIncludedInPrices",
        "nouveau_champ_id", "customField", "discount",
    ].forEach((champ) => delete command[champ]);

    const lineItems = [];

    if (prixProlongation > 0) {
        lineItems.push(creerLigne({
            name: `Prolongation : +12 mois supplémentaires e-Billet n° ${report.ref}`,
            prix: prixProlongation,
            productId: "59925db5-99be-3797-15df-9aaca85334ba",
            imageId: "5192e0_967c61eadc7d409eae2be1cffde6c6df~mv2.jpg",
            taille: "originWidth=400&originHeight=300",
        }));
        report.prolonge = true;
    }

    if (prixER > 0) {
        lineItems.push(creerLigne({
            name: `La Garantie : Échanges et Report e-Billet n° ${report.ref}`,
            prix: prixER,
            productId: "ec1c5528-c66a-1cd1-357f-98724fc56788",
            imageId: "5192e0_dbe6b39e57ff46778c3f744c55f5da47~mv2.jpg",
            taille: "originWidth=3000&originHeight=1875",
        }));
        report.nb_er = (Number(report.nb_er) || 0) + 1;
        report.souscription = true;
    }

    // Adresse : on force uniquement le pays
    const adresseFrance = {
        addressLine: "",
        city: "",
        postalCode: "",
        ...address.contactDetails?.addresses?.[0],
        country: "FR",
    };

    const paye = wixData.methode_paiement === "Successful";
    const identite = {
        email: member.loginEmail,
        lastName: member.lastName,
        firstName: member.firstName,
    };

    const total = arrondi(lineItems.reduce((somme, l) => somme + l.price, 0));
    const tax = arrondi(lineItems.reduce((somme, l) => somme + l.tax, 0));

    Object.assign(command, {
        buyerNote: null,
        paymentStatus: paye ? "PAID" : "NOT_PAID",
        shippingInfo: { ...identite, shipmentDetails: { address: adresseFrance } },
        billingInfo: {
            ...identite,
            paymentMethod: paye ? "Cartes de crédit/débit" : "Offline",
            address: adresseFrance,
        },
        buyerInfo: { ...identite, id: member._id },
        totals: {
            subtotal: arrondi(total - tax),
            total,
            tax,
            taxRate: TVA,
            taxIncluded: true,
        },
        lineItems,
    });

    // L'e-Billet n'est mis à jour qu'après la création réussie de la commande
    const nouvelleCommande = await OrdersService.insert(command);
    await EbilletsService.updateEbillet(report);

    return nouvelleCommande;
}