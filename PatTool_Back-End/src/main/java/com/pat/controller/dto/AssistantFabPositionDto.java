package com.pat.controller.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;

/**
 * Position du bouton flottant de l'assistant, en fractions de la fenêtre
 * (0 = bord gauche / haut, 1 = bord droit / bas). Une entrée Mongo par utilisateur.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AssistantFabPositionDto(
        @NotNull
        @DecimalMin("0.0")
        @DecimalMax("1.0")
        Double xRatio,
        @NotNull
        @DecimalMin("0.0")
        @DecimalMax("1.0")
        Double yRatio
) {}
