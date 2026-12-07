package com.pat.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WikiProxyServiceTest {

    @Test
    void wikidataIdIsTakenFromAUrlOrBareId() {
        assertEquals("Q243", WikiProxyService.normalizeWikidataId("Q243"));
        assertEquals("Q243", WikiProxyService.normalizeWikidataId("https://www.wikidata.org/wiki/Q243"));
        assertEquals("", WikiProxyService.normalizeWikidataId("attraction"));
        assertEquals("", WikiProxyService.normalizeWikidataId(""));
    }

    @Test
    void commonsUrlKeepsTheFileAndDropsAnythingElse() {
        assertEquals(
                "https://commons.wikimedia.org/wiki/Special:FilePath/Eiffel_Tower.jpg?width=960",
                WikiProxyService.commonsThumbnailUrl("Eiffel Tower.jpg", 960)
        );
        assertEquals(
                "https://commons.wikimedia.org/wiki/File:Eiffel_Tower.jpg",
                WikiProxyService.commonsFilePageUrl("File:Eiffel Tower.jpg")
        );
        assertEquals("", WikiProxyService.commonsThumbnailUrl("../secret.jpg", 960));
        assertEquals("", WikiProxyService.commonsThumbnailUrl("https://evil.example/a.jpg", 960));
        assertEquals("", WikiProxyService.commonsThumbnailUrl("notes.pdf", 960));
    }

    @Test
    void nearbyNameMustShareThePlaceAndNotAStreet() {
        assertTrue(WikiProxyService.samePlace(
                "Statue de la vierge", "Statue de la Vierge (Argentan)", 12));
        assertTrue(WikiProxyService.samePlace("Lavoir", "Lavoir communal", 40));
        assertTrue(WikiProxyService.samePlace("Statue de la vierge", "Vierge", 30));
        assertFalse(WikiProxyService.samePlace("Statue de la vierge", "Chemin de la Vierge", 40));
        assertFalse(WikiProxyService.samePlace(
                "Erratic boulder of the Rhone glacier", "Sentier de l'Allondon", 20));
        assertTrue(WikiProxyService.samePlace(
                "Route Sylvo-Pastorale du col du Sac", "Col du Sac", 200));
    }

    @Test
    void coordinateLabelIsNotAPlaceName() throws Exception {
        assertTrue(WikiProxyService.isCoordinateLabel("46.27094, 5.93987"));
        assertFalse(WikiProxyService.isCoordinateLabel("Crêt de la Neige"));
        ObjectMapper mapper = new ObjectMapper();
        JsonNode raw = mapper.readTree("""
                {"elements":[
                  {"type":"node","lat":46.2714,"lon":5.9412,"tags":{"name":"Belvédère","wikidata":"Q1"}},
                  {"type":"node","lat":46.270925,"lon":5.939626,"tags":{"name":"Crêt de la Neige","wikidata":"Q1142554"}},
                  {"type":"way","tags":{"name":"Lélex","wikidata":"Q24643","boundary":"administrative"},"center":{"lat":46.27093,"lon":5.93987}}
                ]}
                """);
        WikiProxyService.NearbyPlace place = WikiProxyService.closestNamedPlace(raw, 46.2709367, 5.9398659, 75);
        assertEquals("Crêt de la Neige", place.name());
        assertEquals("Q1142554", place.wikidata());
    }

    @Test
    void coreNameDropsTheRoadAndKeepsThePlace() {
        assertEquals("col du Sac", WikiProxyService.corePlaceName("Route Sylvo-Pastorale du col du Sac"));
        assertEquals("Tour Eiffel", WikiProxyService.corePlaceName("Tour Eiffel"));
        assertEquals("Vierge", WikiProxyService.corePlaceName("Statue de la Vierge"));
    }

    @Test
    void panoramaxSphereIsShownAsATurningPhoto() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        assertTrue(WikiProxyService.panoramaxPano(mapper.readTree(
                "{\"properties\":{\"pers:interior_orientation\":{\"sensor_array_dimensions\":[3168,1584]}}}")));
        assertTrue(WikiProxyService.panoramaxPano(mapper.readTree(
                "{\"properties\":{\"pers:interior_orientation\":{\"field_of_view\":360}}}")));
        assertTrue(WikiProxyService.equirectFrame(3168, 1584));
        assertFalse(WikiProxyService.panoramaxPano(mapper.readTree(
                "{\"properties\":{\"pers:interior_orientation\":{\"sensor_array_dimensions\":[4000,3000]}}}")));
        assertFalse(WikiProxyService.equirectFrame(4000, 3000));
    }

    @Test
    void panoramaxStoragePictureIsReadThroughTheCatalog() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        assertEquals(
                "https://panoramax.openstreetmap.fr/derivates/a/sd.jpg",
                WikiProxyService.panoramaxImage(mapper.readTree("""
                        {"id":"85f181e0-9a75-44bb-b3ef-7d26f157b620","assets":{"sd":{"href":"https://panoramax.openstreetmap.fr/derivates/a/sd.jpg"}}}
                        """)));
        assertEquals(
                "https://api.panoramax.xyz/api/pictures/85f181e0-9a75-44bb-b3ef-7d26f157b620/sd.jpg",
                WikiProxyService.panoramaxImage(mapper.readTree("""
                        {"id":"85f181e0-9a75-44bb-b3ef-7d26f157b620","assets":{"sd":{"href":"https://panoramax-storage-public-fast.s3.gra.perf.cloud.ovh.net/derivates/a/sd.jpg"}}}
                        """)));
        assertEquals("", WikiProxyService.panoramaxImage(mapper.readTree(
                "{\"id\":\"not-a-picture\",\"assets\":{\"sd\":{\"href\":\"https://evil.example/a.jpg\"}}}")));
    }

    @Test
    void commonsKeepsAPhotographAndDropsAMap() {
        assertTrue(WikiProxyService.scenicCommonsFile(
                "File:Scenic view form the Crêt de la Goutte - panoramio (7).jpg"));
        assertFalse(WikiProxyService.scenicCommonsFile("File:Locator map of Ain.svg"));
        assertFalse(WikiProxyService.scenicCommonsFile("File:Blason ville.png"));
    }

    @Test
    void panoramioFileKeepsTheOldCommonsCopies() {
        assertTrue(WikiProxyService.panoramioFile(
                "File:View from the Crêt de la Neige - panoramio (6).jpg"));
        assertTrue(WikiProxyService.panoramioFile("File:Summit panoramia.jpg"));
        assertFalse(WikiProxyService.panoramioFile("File:Eiffel Tower.jpg"));
        assertEquals(
                "View from the Crêt de la Neige",
                WikiProxyService.panoramioCaption("File:View from the Crêt de la Neige - panoramio (6).jpg"));
    }

    @Test
    void googlePhotoStaysOnGoogleHosts() {
        assertTrue(WikiProxyService.googlePhotoName("places/ChIJabcdefgh/photos/AbCdEfGhIjKl"));
        assertFalse(WikiProxyService.googlePhotoName("../secret"));
        assertFalse(WikiProxyService.googlePhotoName("https://evil.example/a.jpg"));
        assertEquals(
                "https://lh3.googleusercontent.com/a/photo",
                WikiProxyService.googleImageUrl("https://lh3.googleusercontent.com/a/photo"));
        assertEquals("", WikiProxyService.googleImageUrl("https://evil.example/a.jpg"));
        assertEquals(
                "https://maps.google.com/maps/contrib/1",
                WikiProxyService.googlePageUrl("https://maps.google.com/maps/contrib/1"));
        assertEquals("", WikiProxyService.googlePageUrl("https://maps.evil.example/contrib"));
    }

    @Test
    void camptocampKeepsASizedFileAndDropsAnythingElse() {
        assertEquals(
                "https://media.camptocamp.org/c2corg-active/1755253183_2074136837BI.jpg",
                WikiProxyService.camptocampImageUrl("1755253183_2074136837.jpg")
        );
        assertEquals("", WikiProxyService.camptocampImageUrl("../secret.jpg"));
        assertEquals("", WikiProxyService.camptocampImageUrl("https://evil.example/a.jpg"));
    }

    @Test
    void camptocampBoxIsWebMercatorAroundThePlace() {
        double[] summit = WikiProxyService.mercatorToLatLng(660074.8205917277, 5821609.609640827);
        assertEquals(46.256875, summit[0], 0.00002);
        assertEquals(5.929553, summit[1], 0.00002);
        String box = WikiProxyService.webMercatorBbox(summit[0], summit[1], 75);
        String[] edges = box.split(",");
        assertEquals(4, edges.length);
        double west = Double.parseDouble(edges[0]);
        double south = Double.parseDouble(edges[1]);
        double east = Double.parseDouble(edges[2]);
        double north = Double.parseDouble(edges[3]);
        assertTrue(west < 660074.82 && east > 660074.82);
        assertTrue(south < 5821609.61 && north > 5821609.61);
        assertTrue(east - west < 400);
        assertTrue(north - south < 400);
    }

    @Test
    void inaturalistUsesTheLargeRenditionOnItsOwnHosts() {
        assertEquals(
                "https://inaturalist-open-data.s3.amazonaws.com/photos/276164011/large.jpeg",
                WikiProxyService.inaturalistImageUrl(
                        "https://inaturalist-open-data.s3.amazonaws.com/photos/276164011/square.jpeg")
        );
        assertEquals(
                "https://static.inaturalist.org/photos/12/large.jpg",
                WikiProxyService.inaturalistImageUrl("https://static.inaturalist.org/photos/12/medium.jpg")
        );
        assertEquals("", WikiProxyService.inaturalistImageUrl("https://evil.example/photos/12/square.jpg"));
        assertEquals("", WikiProxyService.inaturalistImageUrl("https://static.inaturalist.org/photos/12/original.jpg"));
    }

    @Test
    void mapilioKeepsItsOwnCdnPicture() {
        String hash = "53616c7465645f5f949359ca3bafd5590d3fbbae8143479ace545e6ee695f7f4d233fcf46548676a1a030af87ea25e38";
        assertEquals(
                "https://cdn.mapilio.com/im/" + hash + "/vges71708856404.jpeg/1080",
                WikiProxyService.mapilioImageUrl(hash, "vges71708856404.jpeg", false));
        assertEquals(
                "https://cdn.mapilio.com/im/" + hash + "/vges71708856404.jpeg/2080",
                WikiProxyService.mapilioImageUrl(hash, "vges71708856404.jpeg", true));
        assertEquals("", WikiProxyService.mapilioImageUrl("../secret", "a.jpeg", false));
        assertEquals("", WikiProxyService.mapilioImageUrl(hash, "../a.jpeg", false));
        assertEquals("", WikiProxyService.mapilioImageUrl(hash, "notes.pdf", false));
        assertEquals(
                "https://mapilio.com/app?lat=41.002103&lng=28.970279&zoom=17&pId=6020963",
                WikiProxyService.mapilioPageUrl(41.002103, 28.970279, "6020963"));
        assertEquals("", WikiProxyService.mapilioPageUrl(41.0, 29.0, "abc"));
        assertTrue(WikiProxyService.mapilioPano("8000x4000", 90));
        assertTrue(WikiProxyService.mapilioPano("4000x3000", 360));
        assertFalse(WikiProxyService.mapilioPano("4000x2252", 90.2));
    }

    @Test
    void orthophotoUsesTheSurveyThatCoversThePoint() {
        assertEquals(List.of("ign"), WikiProxyService.orthoProviders(46.430914, 5.346318));
        assertEquals(List.of("swisstopo", "ign"), WikiProxyService.orthoProviders(46.2044, 6.1432));
        assertEquals(List.of("pnoa"), WikiProxyService.orthoProviders(40.4168, -3.7038));
        assertEquals(List.of("ign", "pnoa"), WikiProxyService.orthoProviders(42.60, 1.00));
        assertTrue(WikiProxyService.orthoProviders(40.748, -73.986).isEmpty());

        String ign = WikiProxyService.orthoImageUrl("ign", 46.430914, 5.346318, 75);
        assertTrue(ign.startsWith("https://data.geopf.fr/wms-r/wms?"));
        assertTrue(ign.contains("LAYERS=ORTHOIMAGERY.ORTHOPHOTOS"));
        assertTrue(ign.contains("WIDTH=960"));
        assertTrue(ign.contains("HEIGHT=720"));
        int bbox = ign.indexOf("BBOX=") + 5;
        String[] edges = ign.substring(bbox, ign.indexOf('&', bbox)).split(",");
        double south = Double.parseDouble(edges[0]);
        double west = Double.parseDouble(edges[1]);
        double north = Double.parseDouble(edges[2]);
        double east = Double.parseDouble(edges[3]);
        assertTrue(south < 46.430914 && north > 46.430914);
        assertTrue(west < 5.346318 && east > 5.346318);
        assertTrue((north - south) * 111_320 < 200);
        assertTrue(WikiProxyService.orthoPageUrl("ign", 46.430914, 5.346318)
                .startsWith("https://www.geoportail.gouv.fr/carte?c=5.346318,46.430914"));
        assertTrue(WikiProxyService.orthoImageUrl("swisstopo", 46.2, 6.14, 100)
                .startsWith("https://wms.geo.admin.ch/"));
        assertTrue(WikiProxyService.orthoImageUrl("pnoa", 40.4168, -3.7038, 100)
                .contains("LAYERS=OI.OrthoimageCoverage"));
        assertEquals("", WikiProxyService.orthoImageUrl("https://evil.example", 46.43, 5.34, 75));
        assertEquals(70, WikiProxyService.orthoHalfMeters(50), 0.01);
        assertEquals(220, WikiProxyService.orthoHalfMeters(1000), 0.01);

        byte[] blank = new byte[] {(byte) 0xff, (byte) 0xd8, (byte) 0xff};
        assertFalse(WikiProxyService.orthoJpeg(blank));
        byte[] photo = new byte[20_000];
        photo[0] = (byte) 0xff;
        photo[1] = (byte) 0xd8;
        photo[2] = (byte) 0xff;
        assertTrue(WikiProxyService.orthoJpeg(photo));
        photo[0] = (byte) 0x89;
        assertFalse(WikiProxyService.orthoJpeg(photo));
    }

    @Test
    void kartaviewBuildsTheCdnUrlFromTheStoragePath() {
        assertEquals(
                "https://cdn.kartaview.org/pr:sharp/aHR0cHM6Ly9zdG9yYWdlMTMub3BlbnN0cmVldGNhbS5vcmcvZmlsZXMvcGhvdG8vMjAyMC85LzE0L2x0aC8zMDE5NDc0XzAxYThlXzVmNWY4ZmEyYmE3Y2YuanBn",
                WikiProxyService.kartaviewImageUrl(
                        "storage13/files/photo/2020/9/14/lth/3019474_01a8e_5f5f8fa2ba7cf.jpg")
        );
        assertEquals("", WikiProxyService.kartaviewImageUrl("https://evil.example/a.jpg"));
        assertEquals("", WikiProxyService.kartaviewImageUrl("storage13/files/photo/../secret.jpg"));
    }

    @Test
    void wikipediaTagKeepsLanguageAndTitle() {
        String[] tag = WikiProxyService.parseWikipediaTag("fr:Statue de la Vierge (Argentan)");
        assertEquals("fr", tag[0]);
        assertEquals("Statue de la Vierge (Argentan)", tag[1]);
        String[] url = WikiProxyService.parseWikipediaTag(
                "https://fr.wikipedia.org/wiki/Statue_de_la_Vierge_(Argentan)");
        assertEquals("fr", url[0]);
        assertEquals("Statue de la Vierge (Argentan)", url[1]);
    }

    @Test
    void articleTitleMustMatchThePlaceName() {
        assertTrue(WikiProxyService.titleMatches(
                "Erratic boulder of the Rhone glacier",
                "Erratic boulder of the Rhône glacier"
        ));
        assertTrue(WikiProxyService.titleMatches("Tour Eiffel", "Tour Eiffel"));
        assertFalse(WikiProxyService.titleMatches("Tour", "Tour Eiffel"));
        assertFalse(WikiProxyService.titleMatches("Rhone", "Sentier de l'Allondon"));
    }

    @Test
    void circleCoverKeepsSparsePhotosAndStillReachesTheFarSide() {
        double[][] sparse = {
                {46.30, 5.80, 10},
                {46.301, 5.80, 120},
                {46.302, 5.80, 240}
        };
        assertEquals(3, WikiProxyService.coverCircle(sparse, 250, 48, 0).size());

        double[][] line = new double[40][3];
        for (int i = 0; i < line.length; i++) {
            line[i][0] = 46.3 + (i * 5.0) / 111_320.0;
            line[i][1] = 5.8;
            line[i][2] = i * 5.0;
        }
        List<Integer> kept = WikiProxyService.coverCircle(line, 250, 4, 15);
        assertTrue(kept.size() <= 4);
        assertTrue(kept.size() >= 2);
        double farthest = 0;
        for (int index : kept) {
            farthest = Math.max(farthest, line[index][2]);
        }
        assertTrue(farthest >= 100);
    }

    @Test
    void nextPhotoPageStaysOnTheSourceHost() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        JsonNode mapillary = mapper.readTree(
                "{\"paging\":{\"next\":\"https://graph.mapillary.com/images?after=abc\"}}");
        assertEquals(
                "https://graph.mapillary.com/images?after=abc",
                WikiProxyService.mapillaryNextPage(mapillary));
        JsonNode foreign = mapper.readTree(
                "{\"paging\":{\"next\":\"https://evil.example/images?after=abc\"}}");
        assertEquals("", WikiProxyService.mapillaryNextPage(foreign));
        JsonNode panoramax = mapper.readTree(
                "{\"links\":[{\"rel\":\"next\",\"href\":\"https://api.panoramax.xyz/api/search?page=2\"}]}");
        assertEquals(
                "https://api.panoramax.xyz/api/search?page=2",
                WikiProxyService.panoramaxNextPage(panoramax));
    }
}
