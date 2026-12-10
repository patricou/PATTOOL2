package com.pat.service;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class MapTileProxyServiceTest {

    @Test
    void ignTileIsNotDoubleEncoded() {
        RestTemplate restTemplate = new RestTemplate();
        MockRestServiceServer server = MockRestServiceServer.bindTo(restTemplate).build();
        server.expect(request -> {
            String raw = request.getURI().toASCIIString();
            assertFalse(raw.contains("%252F"), raw);
            assertFalse(raw.contains("%252f"), raw);
        }).andRespond(withSuccess(new byte[]{(byte) 0x89, 0x50, 0x4e, 0x47}, MediaType.IMAGE_PNG));

        var response = new MapTileProxyService(restTemplate, "").getTile("ign-topo", 0, 10, 528, 362);

        assertEquals(200, response.getStatusCode().value());
        assertEquals(MediaType.IMAGE_PNG, response.getHeaders().getContentType());
        server.verify();
    }

    @Test
    void imageTypeDropsCharset() {
        MediaType parsed = MediaType.parseMediaType("image/jpeg;charset=UTF-8");
        MediaType type = MapTileProxyService.imageType("https://data.geopf.fr/wmts", parsed);
        assertEquals(MediaType.IMAGE_JPEG, type);
        assertFalse(type.toString().toLowerCase().contains("charset"));
    }
}
