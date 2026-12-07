package com.kestrel.common.util;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;

@Converter(autoApply = false)
public class TimeframeConverter implements AttributeConverter<Timeframe, String> {

    @Override
    public String convertToDatabaseColumn(Timeframe attribute) {
        return attribute == null ? null : attribute.getCode();
    }

    @Override
    public Timeframe convertToEntityAttribute(String dbData) {
        return dbData == null ? null : Timeframe.fromCode(dbData);
    }
}
