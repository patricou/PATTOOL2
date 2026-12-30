import {
    ORGANISATION_ILLUSION_SKINS,
    ORGANISATION_SCENE_SKINS
} from './organisation-skin-host';

export const MONDE_ILLUSION_SKINS = ORGANISATION_ILLUSION_SKINS;
export const MONDE_SCENE_SKINS = ORGANISATION_SCENE_SKINS;

/**
 * Classic stays off the host so each Monde page keeps its own title, sky and instruments.
 * Other skins use the shared radio-skin classes, read from the page skin controller.
 */
export const MONDE_SKIN_HOST = {
    class: 'pat-skin-host',
    '[class.radio-skin--artdeco]': 'skin.radioSkin === "artdeco"',
    '[class.radio-skin--synthwave]': 'skin.radioSkin === "synthwave"',
    '[class.radio-skin--spaceage]': 'skin.radioSkin === "spaceage"',
    '[class.radio-skin--military]': 'skin.radioSkin === "military"',
    '[class.radio-skin--steampunk]': 'skin.radioSkin === "steampunk"',
    '[class.radio-skin--aurora]': 'skin.radioSkin === "aurora"',
    '[class.radio-skin--aurorose]': 'skin.radioSkin === "aurorose"',
    '[class.radio-skin--aurazur]': 'skin.radioSkin === "aurazur"',
    '[class.radio-skin--auraube]': 'skin.radioSkin === "auraube"',
    '[class.radio-skin--noir]': 'skin.radioSkin === "noir"',
    '[class.radio-skin--bamboo]': 'skin.radioSkin === "bamboo"',
    '[class.radio-skin--porcelain]': 'skin.radioSkin === "porcelain"',
    '[class.radio-skin--carbon]': 'skin.radioSkin === "carbon"',
    '[class.radio-skin--candy]': 'skin.radioSkin === "candy"',
    '[class.radio-skin--espace]': 'skin.radioSkin === "espace"',
    '[class.radio-skin--jazz]': 'skin.radioSkin === "jazz"',
    '[class.radio-skin--sakura]': 'skin.radioSkin === "sakura"',
    '[class.radio-skin--dune]': 'skin.radioSkin === "dune"',
    '[class.radio-skin--lagoon]': 'skin.radioSkin === "lagoon"',
    '[class.radio-skin--ember]': 'skin.radioSkin === "ember"',
    '[class.radio-skin--atelier]': 'skin.radioSkin === "atelier"',
    '[class.radio-skin--glacier]': 'skin.radioSkin === "glacier"',
    '[class.radio-skin--encre]': 'skin.radioSkin === "encre"',
    '[class.radio-skin--chaux]': 'skin.radioSkin === "chaux"',
    '[class.radio-skin--abysse]': 'skin.radioSkin === "abysse"',
    '[class.radio-skin--kanizsa]': 'skin.radioSkin === "kanizsa"',
    '[class.radio-skin--cafewall]': 'skin.radioSkin === "cafewall"',
    '[class.radio-skin--penrose]': 'skin.radioSkin === "penrose"',
    '[class.radio-skin--scintille]': 'skin.radioSkin === "scintille"',
    '[class.radio-skin--barber]': 'skin.radioSkin === "barber"',
    '[class.radio-skin--ebbinghaus]': 'skin.radioSkin === "ebbinghaus"',
    '[class.radio-skin--zollner]': 'skin.radioSkin === "zollner"',
    '[class.radio-skin--necker]': 'skin.radioSkin === "necker"',
    '[class.radio-skin--ouchi]': 'skin.radioSkin === "ouchi"',
    '[class.radio-skin--ehrenstein]': 'skin.radioSkin === "ehrenstein"',
    '[class.radio-skin--safran]': 'skin.radioSkin === "safran"',
    '[class.radio-skin--matcha]': 'skin.radioSkin === "matcha"',
    '[class.radio-skin--grenat]': 'skin.radioSkin === "grenat"',
    '[class.radio-skin--citron]': 'skin.radioSkin === "citron"',
    '[class.radio-skin--patine]': 'skin.radioSkin === "patine"',
    '[class.radio-skin--lavande]': 'skin.radioSkin === "lavande"',
    '[class.radio-skin--corail]': 'skin.radioSkin === "corail"',
    '[class.radio-skin--iris]': 'skin.radioSkin === "iris"',
    '[class.radio-skin--miel]': 'skin.radioSkin === "miel"',
    '[class.radio-skin--pistache]': 'skin.radioSkin === "pistache"',
    '[class.radio-skin--standard]': 'skin.radioSkin === "standard"',
    '[class.radio-skin--standard2]': 'skin.radioSkin === "standard2"'
};
